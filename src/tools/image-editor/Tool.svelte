<script lang="ts">
  import { onDestroy } from "svelte";
  import { loadTTF, type VectorFont } from "jimp/load-ttf";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import ExportModal from "./ExportModal.svelte";
  import NewCanvasModal from "./NewCanvasModal.svelte";
  import LayerThumb from "./LayerThumb.svelte";
  import HistogramView from "./HistogramView.svelte";
  import {
    ACCEPTED_IMPORT_EXTENSIONS,
    BLEND_MODES,
    BlendMode,
    ResizeStrategy,
    createBlankImage,
    readImageFromFile,
    rgbaIntToHex,
    type EditorJimpImage,
  } from "./jimp-instance";
  import {
    DEFAULT_COLOR_ADJUSTMENTS,
    DEFAULT_FILTER_PARAMS,
    DEFAULT_TEXT_DATA,
    type CanvasAnchor,
    type ColorAdjustments,
    type ConvolutionPreset,
    type DocumentSnapshot,
    type EditorLayer,
    type FilterKind,
    type FilterParams,
    type HistogramData,
    type MorphologyOp,
    type Rect,
    type RightPanelTab,
    type TextLayerData,
    type ToolId,
  } from "./editor-types";
  import {
    applyColorAdjustments,
    applyFilterEffect,
    applyWithSelection,
    captureSnapshot,
    clearSelectionOnLayer,
    compositeLayers,
    computeHistogram,
    createLayer,
    cropDocument,
    drawBrushSegment,
    drawGradientOnLayer,
    drawShapeOnLayer,
    eraseSegment,
    extractPaletteHexes,
    fillSelectionOnLayer,
    floodFillOnLayer,
    normalizeRect,
    renderJimpToCanvas,
    renderTextLayerImage,
    resizeCanvasBounds,
    resizeDocument,
    restoreSnapshot,
  } from "./editor-engine";
  import {
    PROJECT_FILE_EXT,
    decodeProjectFile,
    encodeProjectFile,
    isProjectBytes,
  } from "./project-format";

  const MAX_HISTORY = 25;

  // Document state
  let docWidth = $state(0);
  let docHeight = $state(0);
  let docName = $state("untitled");
  let layers = $state<EditorLayer[]>([]);
  let activeLayerId = $state("");
  let renderVersion = $state(0);
  let compositedImage = $state<EditorJimpImage | null>(null);

  // History stack
  let undoStack = $state<DocumentSnapshot[]>([]);
  let redoStack = $state<DocumentSnapshot[]>([]);

  // UI & Viewport state
  let activeTool = $state<ToolId>("brush");
  let rightTab = $state<RightPanelTab>("layers");
  let zoom = $state(1);
  let panX = $state(0);
  let panY = $state(0);
  let cursorPos = $state<{ x: number; y: number } | null>(null);
  let busy = $state(false);
  let statusMsg = $state("");
  let errorMsg = $state("");
  let isDragOver = $state(false);

  // Modals & hidden inputs
  let exportModalOpen = $state(false);
  let newCanvasModalOpen = $state(false);
  let openFileInput = $state<HTMLInputElement | null>(null);
  let importLayerInput = $state<HTMLInputElement | null>(null);
  let fontFileInput = $state<HTMLInputElement | null>(null);
  let textInputEl = $state<HTMLTextAreaElement | null>(null);
  let viewportEl = $state<HTMLDivElement | null>(null);
  let displayCanvasEl = $state<HTMLCanvasElement | null>(null);

  // Text tool state
  let textDraft = $state<TextLayerData>({ ...DEFAULT_TEXT_DATA });
  const customFonts = new Map<string, VectorFont>();
  let customFontNames = $state<string[]>([]);

  // Colors & tool options
  let fgColor = $state("#2563eb");
  let bgColor = $state("#ffffff");
  let brushSize = $state(12);
  let brushOpacity = $state(100);
  let eraserHardness = $state(80);
  let fillTolerance = $state(15);
  let gradientType = $state<"linear" | "radial">("linear");
  let shapeFill = $state(true);
  let shapeStroke = $state(true);
  let shapeStrokeWidth = $state(3);
  let shapeCornerRadius = $state(0);

  // Selection & Crop state
  let selection = $state<Rect | null>(null);
  let cropRect = $state<Rect | null>(null);

  // Dragging state on canvas
  let dragState = $state<
    | { kind: "move"; startX: number; startY: number; origX: number; origY: number }
    | { kind: "pan"; startClientX: number; startClientY: number; origPanX: number; origPanY: number }
    | { kind: "brush" | "eraser"; lastX: number; lastY: number }
    | { kind: "select" | "crop" | "line" | "rect" | "ellipse" | "gradient"; startX: number; startY: number; curX: number; curY: number }
    | null
  >(null);

  // Live preview state for Colors & Filters
  let colorAdj = $state<ColorAdjustments>({ ...DEFAULT_COLOR_ADJUSTMENTS });
  let filterParams = $state<FilterParams>({ ...DEFAULT_FILTER_PARAMS });
  let previewLayerImg = $state<{ layerId: string; image: EditorJimpImage } | null>(null);
  let previewTimer: ReturnType<typeof setTimeout> | null = null;

  // Transform inputs
  let resizeW = $state(800);
  let resizeH = $state(600);
  let resizeLock = $state(true);
  let resizeStrategy = $state<ResizeStrategy>(ResizeStrategy.BICUBIC);
  let canvasNewW = $state(800);
  let canvasNewH = $state(600);
  let canvasAnchor = $state<CanvasAnchor>("mc");
  let customAngle = $state(15);
  let skewX = $state(10);
  let skewY = $state(0);

  // Info (histogram & palette)
  let histogram = $state<HistogramData | null>(null);
  let palette = $state<string[]>([]);
  let renamingLayerId = $state<string | null>(null);
  let renameDraft = $state("");

  let hasDocument = $derived(docWidth > 0 && docHeight > 0 && layers.length > 0);
  let activeLayer = $derived(layers.find((l) => l.id === activeLayerId) ?? null);
  let activeLayerIndex = $derived(layers.findIndex((l) => l.id === activeLayerId));
  let reversedLayers = $derived([...layers].reverse());

  let hasColorChanges = $derived(
    colorAdj.brightness !== 0 ||
      colorAdj.contrast !== 0 ||
      colorAdj.exposure !== 0 ||
      colorAdj.hue !== 0 ||
      colorAdj.saturation !== 0 ||
      colorAdj.vibrance !== 0 ||
      colorAdj.red !== 0 ||
      colorAdj.green !== 0 ||
      colorAdj.blue !== 0,
  );

  const TOOLS_LIST: { id: ToolId; icon: string; shortcut: string; labelKey: string }[] = [
    { id: "move", icon: "move", shortcut: "V", labelKey: "ie.tool.move" },
    { id: "select", icon: "box-select", shortcut: "M", labelKey: "ie.tool.select" },
    { id: "crop", icon: "crop", shortcut: "C", labelKey: "ie.tool.crop" },
    { id: "text", icon: "type", shortcut: "T", labelKey: "ie.tool.text" },
    { id: "brush", icon: "paintbrush", shortcut: "B", labelKey: "ie.tool.brush" },
    { id: "eraser", icon: "eraser", shortcut: "E", labelKey: "ie.tool.eraser" },
    { id: "fill", icon: "paint-bucket", shortcut: "G", labelKey: "ie.tool.fill" },
    { id: "gradient", icon: "blend", shortcut: "L", labelKey: "ie.tool.gradient" },
    { id: "line", icon: "minus", shortcut: "N", labelKey: "ie.tool.line" },
    { id: "rect", icon: "rect-tool", shortcut: "U", labelKey: "ie.tool.rect" },
    { id: "ellipse", icon: "circle-tool", shortcut: "O", labelKey: "ie.tool.ellipse" },
    { id: "eyedropper", icon: "pipette", shortcut: "I", labelKey: "ie.tool.eyedropper" },
    { id: "pan", icon: "hand", shortcut: "H", labelKey: "ie.tool.pan" },
  ];

  const FILTER_LIST: { id: FilterKind; labelKey: string }[] = [
    { id: "gaussian", labelKey: "ie.filter.gaussian" },
    { id: "blur", labelKey: "ie.filter.blur" },
    { id: "sharpen", labelKey: "ie.filter.sharpen" },
    { id: "median", labelKey: "ie.filter.median" },
    { id: "bilateral", labelKey: "ie.filter.bilateral" },
    { id: "pixelate", labelKey: "ie.filter.pixelate" },
    { id: "grain", labelKey: "ie.filter.grain" },
    { id: "fisheye", labelKey: "ie.filter.fisheye" },
    { id: "threshold", labelKey: "ie.filter.threshold" },
    { id: "posterize", labelKey: "ie.filter.posterize" },
    { id: "quantize", labelKey: "ie.filter.quantize" },
    { id: "dither", labelKey: "ie.filter.dither" },
    { id: "morphology", labelKey: "ie.filter.morphology" },
    { id: "convolute", labelKey: "ie.filter.convolute" },
    { id: "roundCorners", labelKey: "ie.filter.roundCorners" },
    { id: "border", labelKey: "ie.filter.border" },
    { id: "boxShadow", labelKey: "ie.filter.boxShadow" },
    { id: "circle", labelKey: "ie.filter.circle" },
  ];

  const ANCHORS: CanvasAnchor[] = ["tl", "tc", "tr", "ml", "mc", "mr", "bl", "bc", "br"];

  onDestroy(() => {
    if (previewTimer) clearTimeout(previewTimer);
  });

  function syncDimensionInputs() {
    resizeW = docWidth;
    resizeH = docHeight;
    canvasNewW = docWidth;
    canvasNewH = docHeight;
  }

  function recomposite(updateAnalytics = true) {
    if (!hasDocument) {
      compositedImage = null;
      return;
    }
    const comp = compositeLayers(docWidth, docHeight, layers, previewLayerImg ?? undefined);
    compositedImage = comp;
    if (displayCanvasEl) {
      renderJimpToCanvas(comp, displayCanvasEl);
    }
    if (updateAnalytics) {
      histogram = computeHistogram(comp);
      palette = extractPaletteHexes(comp, 8);
    }
  }

  // Re-render to display canvas when element mounts or compositedImage changes
  $effect(() => {
    if (displayCanvasEl && compositedImage) {
      renderJimpToCanvas(compositedImage, displayCanvasEl);
    }
  });

  // Sync text tool controls when selecting an existing editable text layer
  $effect(() => {
    if (activeLayer?.textData) {
      textDraft = { ...activeLayer.textData };
    }
  });

  function createTextLayerAt(x: number, y: number) {
    if (!hasDocument) return;
    clearPreview();
    pushUndo(t("ie.tool.text"));
    const td: TextLayerData = {
      ...textDraft,
      text: textDraft.text.trim() ? textDraft.text : t("ie.text.defaultContent"),
      color: textDraft.color || fgColor,
    };
    const img = renderTextLayerImage(td, customFonts);
    const label = td.text.split(/\r?\n/)[0]?.slice(0, 18) || t("ie.tool.text");
    const layer = createLayer(label, img, {
      x: Math.round(x),
      y: Math.round(y),
      textData: td,
    });
    const idx = activeLayerIndex >= 0 ? activeLayerIndex + 1 : layers.length;
    const next = [...layers];
    next.splice(idx, 0, layer);
    layers = next;
    activeLayerId = layer.id;
    renderVersion += 1;
    recomposite();
    requestAnimationFrame(() => textInputEl?.focus());
  }

  function updateActiveTextLayer(patch: Partial<TextLayerData>, recordUndo = false) {
    textDraft = { ...textDraft, ...patch };
    if (!activeLayer?.textData || activeLayer.locked) return;
    clearPreview();
    if (recordUndo) pushUndo(t("ie.tool.text"));
    const nextTd: TextLayerData = { ...activeLayer.textData, ...patch };
    activeLayer.textData = nextTd;
    activeLayer.image = renderTextLayerImage(nextTd, customFonts);
    const firstLine = nextTd.text.split(/\r?\n/)[0]?.trim();
    if (firstLine) {
      activeLayer.name = firstLine.slice(0, 20);
    }
    layers = [...layers];
    renderVersion += 1;
    recomposite(false);
  }

  function rasterizeActiveTextLayer() {
    if (!activeLayer?.textData || activeLayer.locked) return;
    pushUndo(t("ie.text.rasterize"));
    activeLayer.textData = undefined;
    layers = [...layers];
  }

  async function loadCustomFontFile(file: File) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const vfont = await loadTTF(bytes);
      const name = file.name.replace(/\.[^.]+$/, "") || "CustomFont";
      customFonts.set(name, vfont);
      if (!customFontNames.includes(name)) {
        customFontNames = [...customFontNames, name];
      }
      updateActiveTextLayer({ fontFamily: name }, true);
      recomposite(true);
    } catch (e) {
      errorMsg = `${t("ie.text.fontLoadError")}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  function pushUndo(label: string) {
    if (!hasDocument) return;
    const snap = captureSnapshot(label, docWidth, docHeight, activeLayerId, layers);
    undoStack = [...undoStack.slice(-(MAX_HISTORY - 1)), snap];
    redoStack = [];
  }

  function undo() {
    if (undoStack.length === 0) return;
    clearPreview();
    const current = captureSnapshot("redo", docWidth, docHeight, activeLayerId, layers);
    redoStack = [...redoStack.slice(-(MAX_HISTORY - 1)), current];
    const prev = undoStack[undoStack.length - 1]!;
    undoStack = undoStack.slice(0, -1);
    const restored = restoreSnapshot(prev);
    docWidth = restored.width;
    docHeight = restored.height;
    layers = restored.layers;
    activeLayerId = restored.activeLayerId;
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
  }

  function redo() {
    if (redoStack.length === 0) return;
    clearPreview();
    const current = captureSnapshot("undo", docWidth, docHeight, activeLayerId, layers);
    undoStack = [...undoStack.slice(-(MAX_HISTORY - 1)), current];
    const next = redoStack[redoStack.length - 1]!;
    redoStack = redoStack.slice(0, -1);
    const restored = restoreSnapshot(next);
    docWidth = restored.width;
    docHeight = restored.height;
    layers = restored.layers;
    activeLayerId = restored.activeLayerId;
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
  }

  function fitZoom() {
    if (!viewportEl || docWidth <= 0 || docHeight <= 0) {
      zoom = 1;
      panX = 0;
      panY = 0;
      return;
    }
    const pad = 48;
    const availW = Math.max(120, viewportEl.clientWidth - pad);
    const availH = Math.max(120, viewportEl.clientHeight - pad);
    const fit = Math.min(availW / docWidth, availH / docHeight, 1.5);
    zoom = Math.max(0.1, Math.round(fit * 100) / 100);
    panX = 0;
    panY = 0;
  }

  function clearPreview() {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    if (previewLayerImg) {
      previewLayerImg = null;
      recomposite(false);
    }
  }

  // ---- Document Creation & File I/O ----

  function createNewDocument(w: number, h: number, bg: string | "transparent") {
    clearPreview();
    const img = createBlankImage(w, h, bg === "transparent" ? 0x00000000 : bg);
    const baseLayer = createLayer(t("ie.layer.background"), img);
    docWidth = w;
    docHeight = h;
    docName = "canvas";
    layers = [baseLayer];
    activeLayerId = baseLayer.id;
    undoStack = [];
    redoStack = [];
    selection = null;
    cropRect = null;
    errorMsg = "";
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
    requestAnimationFrame(() => fitZoom());
  }

  function createSampleComposition() {
    clearPreview();
    const w = 800;
    const h = 520;

    // Layer 1: Sunset gradient sky
    const bgImg = createBlankImage(w, h, 0x00000000);
    bgImg.drawRect({
      x: 0,
      y: 0,
      w,
      h,
      fill: {
        type: "linear",
        x1: 0,
        y1: 0,
        x2: 0,
        y2: h,
        stops: [
          { offset: 0, color: "#0f172a" },
          { offset: 0.45, color: "#312e81" },
          { offset: 0.8, color: "#db2777" },
          { offset: 1, color: "#f97316" },
        ],
        dither: true,
      },
    });
    const skyLayer = createLayer("Gradient Sky", bgImg);

    // Layer 2: Sun glow with radial gradient + Screen blend mode
    const sunImg = createBlankImage(w, h, 0x00000000);
    sunImg.drawEllipse({
      cx: 400,
      cy: 270,
      rx: 135,
      ry: 135,
      fill: {
        type: "radial",
        cx: 400,
        cy: 270,
        r: 135,
        stops: [
          { offset: 0, color: "#fef08a" },
          { offset: 0.65, color: "#fb923c" },
          { offset: 1, color: { r: 249, g: 115, b: 22, a: 0 } },
        ],
      },
    });
    const sunLayer = createLayer("Sun Glow", sunImg, { blendMode: BlendMode.SCREEN, opacity: 92 });

    // Layer 3: Layered mountain silhouettes
    const mtnImg = createBlankImage(w, h, 0x00000000);
    mtnImg.drawPolygon({
      points: [
        [0, 520],
        [0, 360],
        [150, 260],
        [290, 345],
        [470, 225],
        [640, 340],
        [800, 275],
        [800, 520],
      ],
      closed: true,
      fill: "#1e1b4b",
    });
    mtnImg.drawPolygon({
      points: [
        [0, 520],
        [0, 415],
        [190, 330],
        [360, 410],
        [560, 320],
        [720, 390],
        [800, 365],
        [800, 520],
      ],
      closed: true,
      fill: "#0f172a",
    });
    const mtnLayer = createLayer("Mountains", mtnImg);

    docWidth = w;
    docHeight = h;
    docName = "sunset-layers";
    layers = [skyLayer, sunLayer, mtnLayer];
    activeLayerId = sunLayer.id;
    undoStack = [];
    redoStack = [];
    selection = null;
    cropRect = null;
    errorMsg = "";
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
    requestAnimationFrame(() => fitZoom());
  }

  async function saveProjectFile() {
    if (!hasDocument || busy) return;
    busy = true;
    errorMsg = "";
    statusMsg = t("ie.status.saving");
    try {
      clearPreview();
      const blob = await encodeProjectFile({
        docName,
        width: docWidth,
        height: docHeight,
        activeLayerId,
        fgColor,
        bgColor,
        selection,
        layers,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${docName.trim() || "project"}.${PROJECT_FILE_EXT}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      statusMsg = "";
    }
  }

  async function openImageFile(file: File) {
    busy = true;
    errorMsg = "";
    statusMsg = t("ie.status.decoding");
    try {
      clearPreview();
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      if (isProjectBytes(rawBytes)) {
        const restored = await decodeProjectFile(rawBytes);
        docWidth = restored.width;
        docHeight = restored.height;
        docName = restored.docName || file.name.replace(/\.[^.]+$/, "") || "project";
        layers = restored.layers;
        activeLayerId = restored.activeLayerId;
        fgColor = restored.fgColor;
        bgColor = restored.bgColor;
        selection = restored.selection;
        cropRect = null;
        undoStack = [];
        redoStack = [];
        syncDimensionInputs();
        renderVersion += 1;
        recomposite();
        requestAnimationFrame(() => fitZoom());
        return;
      }

      const img = await readImageFromFile(file);
      const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
      const layer = createLayer(baseName, img);
      docWidth = img.width;
      docHeight = img.height;
      docName = baseName;
      layers = [layer];
      activeLayerId = layer.id;
      undoStack = [];
      redoStack = [];
      selection = null;
      cropRect = null;
      syncDimensionInputs();
      renderVersion += 1;
      recomposite();
      requestAnimationFrame(() => fitZoom());
    } catch (e) {
      errorMsg = `${t("ie.status.decodeError")}: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      busy = false;
      statusMsg = "";
    }
  }

  async function importFileAsLayer(file: File) {
    if (!hasDocument) {
      await openImageFile(file);
      return;
    }
    busy = true;
    errorMsg = "";
    statusMsg = t("ie.status.decoding");
    try {
      clearPreview();
      pushUndo(t("ie.layer.import"));
      const img = await readImageFromFile(file);
      const baseName = file.name.replace(/\.[^.]+$/, "") || "Layer";
      const cx = Math.round((docWidth - img.width) / 2);
      const cy = Math.round((docHeight - img.height) / 2);
      const layer = createLayer(baseName, img, { x: cx, y: cy });
      layers = [...layers, layer];
      activeLayerId = layer.id;
      renderVersion += 1;
      recomposite();
    } catch (e) {
      errorMsg = `${t("ie.status.decodeError")}: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      busy = false;
      statusMsg = "";
    }
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragOver = false;
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const file = files[0]!;
    if (file.name.toLowerCase().endsWith(`.${PROJECT_FILE_EXT}`)) {
      await openImageFile(file);
      return;
    }
    if (hasDocument) {
      await importFileAsLayer(file);
    } else {
      await openImageFile(file);
    }
  }

  // ---- Layer Operations ----

  function addBlankLayer() {
    if (!hasDocument) return;
    clearPreview();
    pushUndo(t("ie.layer.new"));
    const img = createBlankImage(docWidth, docHeight, 0x00000000);
    const layer = createLayer(`${t("ie.layer.defaultName")} ${layers.length + 1}`, img);
    const idx = activeLayerIndex >= 0 ? activeLayerIndex + 1 : layers.length;
    const next = [...layers];
    next.splice(idx, 0, layer);
    layers = next;
    activeLayerId = layer.id;
    renderVersion += 1;
    recomposite();
  }

  function duplicateActiveLayer() {
    if (!activeLayer) return;
    clearPreview();
    pushUndo(t("ie.layer.duplicate"));
    const copy = createLayer(`${activeLayer.name} copy`, activeLayer.image.clone(), {
      x: activeLayer.x,
      y: activeLayer.y,
      opacity: activeLayer.opacity,
      blendMode: activeLayer.blendMode,
      visible: activeLayer.visible,
      textData: activeLayer.textData ? { ...activeLayer.textData } : undefined,
    });
    const next = [...layers];
    next.splice(activeLayerIndex + 1, 0, copy);
    layers = next;
    activeLayerId = copy.id;
    renderVersion += 1;
    recomposite();
  }

  function deleteActiveLayer() {
    if (!activeLayer || layers.length <= 1) return;
    clearPreview();
    pushUndo(t("ie.layer.delete"));
    const idx = activeLayerIndex;
    layers = layers.filter((l) => l.id !== activeLayer.id);
    activeLayerId = layers[Math.max(0, idx - 1)]?.id ?? layers[0]!.id;
    renderVersion += 1;
    recomposite();
  }

  function moveLayerOrder(layerId: string, dir: "up" | "down") {
    const idx = layers.findIndex((l) => l.id === layerId);
    if (idx < 0) return;
    const target = dir === "up" ? idx + 1 : idx - 1;
    if (target < 0 || target >= layers.length) return;
    clearPreview();
    pushUndo(t("ie.layer.reorder"));
    const next = [...layers];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item!);
    layers = next;
    recomposite();
  }

  function mergeLayerDown() {
    if (!activeLayer || activeLayerIndex <= 0) return;
    clearPreview();
    pushUndo(t("ie.layer.mergeDown"));
    const lower = layers[activeLayerIndex - 1]!;
    const mergedImg = createBlankImage(docWidth, docHeight, 0x00000000);
    mergedImg.composite(lower.image, Math.round(lower.x), Math.round(lower.y), {
      mode: BlendMode.SRC_OVER,
      opacitySource: lower.opacity / 100,
    });
    mergedImg.composite(activeLayer.image, Math.round(activeLayer.x), Math.round(activeLayer.y), {
      mode: activeLayer.blendMode,
      opacitySource: activeLayer.opacity / 100,
    });
    const mergedLayer = createLayer(lower.name, mergedImg, {
      opacity: 100,
      blendMode: lower.blendMode,
      visible: lower.visible,
    });
    const next = [...layers];
    next.splice(activeLayerIndex - 1, 2, mergedLayer);
    layers = next;
    activeLayerId = mergedLayer.id;
    renderVersion += 1;
    recomposite();
  }

  function flattenAllLayers() {
    if (!hasDocument || layers.length <= 1) return;
    clearPreview();
    pushUndo(t("ie.layer.flatten"));
    const flat = compositeLayers(docWidth, docHeight, layers);
    const layer = createLayer(t("ie.layer.background"), flat);
    layers = [layer];
    activeLayerId = layer.id;
    renderVersion += 1;
    recomposite();
  }

  function fitLayerToCanvas() {
    if (!activeLayer) return;
    clearPreview();
    pushUndo(t("ie.layer.fitCanvas"));
    const expanded = createBlankImage(docWidth, docHeight, 0x00000000);
    expanded.composite(activeLayer.image, Math.round(activeLayer.x), Math.round(activeLayer.y));
    activeLayer.image = expanded;
    activeLayer.x = 0;
    activeLayer.y = 0;
    layers = [...layers];
    renderVersion += 1;
    recomposite();
  }

  function toggleLayerVisible(id: string) {
    layers = layers.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l));
    recomposite();
  }

  function toggleLayerLock(id: string) {
    layers = layers.map((l) => (l.id === id ? { ...l, locked: !l.locked } : l));
  }

  function updateActiveLayerOpacity(val: number) {
    if (!activeLayer) return;
    activeLayer.opacity = val;
    layers = [...layers];
    recomposite(false);
  }

  function updateActiveLayerBlend(mode: BlendMode) {
    if (!activeLayer) return;
    pushUndo("Blend mode");
    activeLayer.blendMode = mode;
    layers = [...layers];
    recomposite();
  }

  function startRename(layer: EditorLayer) {
    renamingLayerId = layer.id;
    renameDraft = layer.name;
  }

  function commitRename() {
    if (!renamingLayerId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      layers = layers.map((l) => (l.id === renamingLayerId ? { ...l, name: trimmed } : l));
    }
    renamingLayerId = null;
  }

  // ---- Canvas Coordinate Mapping & Pointer Handlers ----

  function getCanvasCoords(e: PointerEvent): { x: number; y: number } {
    if (!displayCanvasEl) return { x: 0, y: 0 };
    const rect = displayCanvasEl.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * docWidth;
    const y = ((e.clientY - rect.top) / rect.height) * docHeight;
    return { x, y };
  }

  function onStagePointerDown(e: PointerEvent) {
    if (!hasDocument || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    const pt = getCanvasCoords(e);
    cursorPos = { x: Math.floor(pt.x), y: Math.floor(pt.y) };

    if (activeTool === "pan") {
      dragState = {
        kind: "pan",
        startClientX: e.clientX,
        startClientY: e.clientY,
        origPanX: panX,
        origPanY: panY,
      };
      return;
    }

    if (activeTool === "eyedropper") {
      if (compositedImage) {
        const px = Math.max(0, Math.min(docWidth - 1, Math.floor(pt.x)));
        const py = Math.max(0, Math.min(docHeight - 1, Math.floor(pt.y)));
        fgColor = rgbaIntToHex(compositedImage.getPixelColor(px, py));
      }
      return;
    }

    if (activeTool === "select") {
      dragState = { kind: "select", startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y };
      selection = null;
      return;
    }

    if (activeTool === "crop") {
      dragState = { kind: "crop", startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y };
      cropRect = null;
      return;
    }

    if (activeTool === "text") {
      // If clicking inside an existing visible text layer (top-to-bottom), select it for editing
      for (let i = layers.length - 1; i >= 0; i--) {
        const l = layers[i]!;
        if (!l.visible || !l.textData) continue;
        if (pt.x >= l.x && pt.x <= l.x + l.image.width && pt.y >= l.y && pt.y <= l.y + l.image.height) {
          activeLayerId = l.id;
          requestAnimationFrame(() => textInputEl?.focus());
          return;
        }
      }
      // Otherwise create a new editable text layer at click coordinates
      textDraft = { ...textDraft, color: fgColor };
      createTextLayerAt(pt.x, pt.y);
      return;
    }

    if (!activeLayer || activeLayer.locked) {
      errorMsg = t("ie.status.layerLocked");
      return;
    }
    errorMsg = "";
    clearPreview();

    if (activeTool === "move") {
      pushUndo(t("ie.tool.move"));
      dragState = {
        kind: "move",
        startX: pt.x,
        startY: pt.y,
        origX: activeLayer.x,
        origY: activeLayer.y,
      };
      return;
    }

    if (activeTool === "fill") {
      pushUndo(t("ie.tool.fill"));
      const ok = floodFillOnLayer(activeLayer, pt.x, pt.y, fgColor, brushOpacity, fillTolerance);
      if (ok) {
        renderVersion += 1;
        recomposite();
      }
      return;
    }

    if (activeTool === "brush") {
      pushUndo(t("ie.tool.brush"));
      drawBrushSegment(activeLayer, pt.x, pt.y, pt.x, pt.y, fgColor, brushSize, brushOpacity);
      dragState = { kind: "brush", lastX: pt.x, lastY: pt.y };
      recomposite(false);
      return;
    }

    if (activeTool === "eraser") {
      pushUndo(t("ie.tool.eraser"));
      eraseSegment(activeLayer, pt.x, pt.y, pt.x, pt.y, brushSize, eraserHardness);
      dragState = { kind: "eraser", lastX: pt.x, lastY: pt.y };
      recomposite(false);
      return;
    }

    if (activeTool === "line" || activeTool === "rect" || activeTool === "ellipse" || activeTool === "gradient") {
      dragState = { kind: activeTool, startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y };
    }
  }

  function onStagePointerMove(e: PointerEvent) {
    if (!hasDocument) return;
    const pt = getCanvasCoords(e);
    cursorPos = { x: Math.floor(pt.x), y: Math.floor(pt.y) };

    if (!dragState) return;

    if (dragState.kind === "pan") {
      panX = dragState.origPanX + (e.clientX - dragState.startClientX);
      panY = dragState.origPanY + (e.clientY - dragState.startClientY);
      return;
    }

    if (dragState.kind === "move" && activeLayer) {
      activeLayer.x = Math.round(dragState.origX + (pt.x - dragState.startX));
      activeLayer.y = Math.round(dragState.origY + (pt.y - dragState.startY));
      layers = [...layers];
      recomposite(false);
      return;
    }

    if (dragState.kind === "brush" && activeLayer) {
      drawBrushSegment(activeLayer, dragState.lastX, dragState.lastY, pt.x, pt.y, fgColor, brushSize, brushOpacity);
      dragState = { kind: "brush", lastX: pt.x, lastY: pt.y };
      recomposite(false);
      return;
    }

    if (dragState.kind === "eraser" && activeLayer) {
      eraseSegment(activeLayer, dragState.lastX, dragState.lastY, pt.x, pt.y, brushSize, eraserHardness);
      dragState = { kind: "eraser", lastX: pt.x, lastY: pt.y };
      recomposite(false);
      return;
    }

    if (
      dragState.kind === "select" ||
      dragState.kind === "crop" ||
      dragState.kind === "line" ||
      dragState.kind === "rect" ||
      dragState.kind === "ellipse" ||
      dragState.kind === "gradient"
    ) {
      dragState = { ...dragState, curX: pt.x, curY: pt.y };
      if (dragState.kind === "select") {
        selection = normalizeRect(dragState.startX, dragState.startY, pt.x, pt.y, docWidth, docHeight);
      } else if (dragState.kind === "crop") {
        cropRect = normalizeRect(dragState.startX, dragState.startY, pt.x, pt.y, docWidth, docHeight);
      }
    }
  }

  function onStagePointerUp(e: PointerEvent) {
    if (!dragState) return;
    const state = dragState;
    dragState = null;

    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    }

    if (state.kind === "select") {
      if (selection && (selection.w < 2 || selection.h < 2)) selection = null;
      return;
    }
    if (state.kind === "crop") {
      if (cropRect && (cropRect.w < 2 || cropRect.h < 2)) cropRect = null;
      return;
    }
    if (state.kind === "brush" || state.kind === "eraser" || state.kind === "move") {
      renderVersion += 1;
      recomposite(true);
      return;
    }
    if (!activeLayer || activeLayer.locked) return;

    if (state.kind === "gradient") {
      pushUndo(t("ie.tool.gradient"));
      drawGradientOnLayer(
        activeLayer,
        state.startX,
        state.startY,
        state.curX,
        state.curY,
        fgColor,
        bgColor,
        brushOpacity,
        gradientType,
        selection,
      );
      renderVersion += 1;
      recomposite();
      return;
    }

    if (state.kind === "line" || state.kind === "rect" || state.kind === "ellipse") {
      pushUndo(t(`ie.tool.${state.kind}`));
      drawShapeOnLayer(activeLayer, state.kind, state.startX, state.startY, state.curX, state.curY, {
        fillEnabled: shapeFill,
        strokeEnabled: shapeStroke,
        fillHex: fgColor,
        strokeHex: bgColor,
        strokeWidth: shapeStrokeWidth,
        cornerRadius: shapeCornerRadius,
        opacityPct: brushOpacity,
      });
      renderVersion += 1;
      recomposite();
    }
  }

  function onViewportWheel(e: WheelEvent) {
    if (!hasDocument || (!e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    zoom = Math.max(0.1, Math.min(16, Math.round(zoom * factor * 100) / 100));
  }

  // ---- Selection & Crop Actions ----

  function clampRectField(current: Rect | null, field: "x" | "y" | "w" | "h", rawVal: number): Rect {
    const val = Number.isFinite(rawVal) ? Math.round(rawVal) : 0;
    const base: Rect = current
      ? { ...current }
      : { x: 0, y: 0, w: Math.min(200, docWidth), h: Math.min(200, docHeight) };

    if (field === "x") {
      base.x = Math.max(0, Math.min(Math.max(0, docWidth - 1), val));
      base.w = Math.max(1, Math.min(base.w, docWidth - base.x));
    } else if (field === "y") {
      base.y = Math.max(0, Math.min(Math.max(0, docHeight - 1), val));
      base.h = Math.max(1, Math.min(base.h, docHeight - base.y));
    } else if (field === "w") {
      base.w = Math.max(1, Math.min(docWidth - base.x, val));
    } else if (field === "h") {
      base.h = Math.max(1, Math.min(docHeight - base.y, val));
    }
    return base;
  }

  function updateSelectionField(field: "x" | "y" | "w" | "h", rawVal: number) {
    if (!hasDocument) return;
    selection = clampRectField(selection, field, rawVal);
  }

  function updateCropField(field: "x" | "y" | "w" | "h", rawVal: number) {
    if (!hasDocument) return;
    cropRect = clampRectField(cropRect, field, rawVal);
  }

  function selectAllCanvas() {
    if (!hasDocument) return;
    selection = { x: 0, y: 0, w: docWidth, h: docHeight };
  }

  function fillSelectionWith(hex: string) {
    if (!activeLayer || activeLayer.locked || !selection) return;
    clearPreview();
    pushUndo(t("ie.selection.fill"));
    fillSelectionOnLayer(activeLayer, selection, hex, brushOpacity);
    renderVersion += 1;
    recomposite();
  }

  function clearSelectionArea() {
    if (!activeLayer || activeLayer.locked || !selection) return;
    clearPreview();
    pushUndo(t("ie.selection.clear"));
    clearSelectionOnLayer(activeLayer, selection);
    renderVersion += 1;
    recomposite();
  }

  function applyCrop(rect: Rect | null) {
    if (!hasDocument || !rect || rect.w < 1 || rect.h < 1) return;
    clearPreview();
    pushUndo(t("ie.tool.crop"));
    layers = cropDocument(rect, layers);
    docWidth = rect.w;
    docHeight = rect.h;
    cropRect = null;
    selection = null;
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
    requestAnimationFrame(() => fitZoom());
  }

  // ---- Colors & Live Preview ----

  function scheduleColorPreview() {
    if (!activeLayer) return;
    if (previewTimer) clearTimeout(previewTimer);
    if (!hasColorChanges) {
      clearPreview();
      return;
    }
    previewTimer = setTimeout(() => {
      if (!activeLayer) return;
      const previewed = applyWithSelection(activeLayer, selection, (img) =>
        applyColorAdjustments(img, colorAdj),
      );
      previewLayerImg = { layerId: activeLayer.id, image: previewed };
      recomposite(false);
    }, 55);
  }

  function commitColorAdjustments() {
    if (!activeLayer || activeLayer.locked || !hasColorChanges) return;
    clearPreview();
    pushUndo(t("ie.tab.colors"));
    activeLayer.image = applyWithSelection(activeLayer, selection, (img) =>
      applyColorAdjustments(img, colorAdj),
    );
    colorAdj = { ...DEFAULT_COLOR_ADJUSTMENTS };
    layers = [...layers];
    renderVersion += 1;
    recomposite();
  }

  function resetColorAdjustments() {
    colorAdj = { ...DEFAULT_COLOR_ADJUSTMENTS };
    clearPreview();
  }

  function applyQuickColorOp(op: "greyscale" | "sepia" | "invert" | "normalize") {
    if (!activeLayer || activeLayer.locked) return;
    clearPreview();
    pushUndo(op);
    activeLayer.image = applyWithSelection(activeLayer, selection, (img) => {
      if (op === "greyscale") img.greyscale();
      else if (op === "sepia") img.sepia();
      else if (op === "invert") img.invert();
      else if (op === "normalize") img.normalize();
    });
    layers = [...layers];
    renderVersion += 1;
    recomposite();
  }

  // ---- Filters & Live Preview ----

  function previewCurrentFilter() {
    if (!activeLayer) return;
    busy = true;
    requestAnimationFrame(() => {
      try {
        if (!activeLayer) return;
        const previewed = applyWithSelection(activeLayer, selection, (img) =>
          applyFilterEffect(img, filterParams),
        );
        previewLayerImg = { layerId: activeLayer.id, image: previewed };
        recomposite(false);
      } catch (e) {
        errorMsg = e instanceof Error ? e.message : String(e);
      } finally {
        busy = false;
      }
    });
  }

  function commitCurrentFilter() {
    if (!activeLayer || activeLayer.locked) return;
    clearPreview();
    busy = true;
    requestAnimationFrame(() => {
      try {
        if (!activeLayer) return;
        pushUndo(t(`ie.filter.${filterParams.kind}`));
        activeLayer.image = applyWithSelection(activeLayer, selection, (img) =>
          applyFilterEffect(img, filterParams),
        );
        layers = [...layers];
        renderVersion += 1;
        recomposite();
      } catch (e) {
        errorMsg = e instanceof Error ? e.message : String(e);
      } finally {
        busy = false;
      }
    });
  }

  // ---- Transform Operations ----

  function onResizeWChange(val: number) {
    resizeW = Math.max(1, Math.min(8192, Math.round(val) || 1));
    if (resizeLock && docWidth > 0 && docHeight > 0) {
      resizeH = Math.max(1, Math.round((resizeW / docWidth) * docHeight));
    }
  }

  function onResizeHChange(val: number) {
    resizeH = Math.max(1, Math.min(8192, Math.round(val) || 1));
    if (resizeLock && docWidth > 0 && docHeight > 0) {
      resizeW = Math.max(1, Math.round((resizeH / docHeight) * docWidth));
    }
  }

  function applyResizeDocument() {
    if (!hasDocument || resizeW < 1 || resizeH < 1) return;
    clearPreview();
    pushUndo(t("ie.transform.resizeImage"));
    layers = resizeDocument(docWidth, docHeight, resizeW, resizeH, resizeStrategy, layers);
    docWidth = resizeW;
    docHeight = resizeH;
    selection = null;
    cropRect = null;
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
  }

  function applyCanvasSize() {
    if (!hasDocument || canvasNewW < 1 || canvasNewH < 1) return;
    clearPreview();
    pushUndo(t("ie.transform.canvasSize"));
    layers = resizeCanvasBounds(docWidth, docHeight, canvasNewW, canvasNewH, canvasAnchor, layers);
    docWidth = canvasNewW;
    docHeight = canvasNewH;
    selection = null;
    cropRect = null;
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
  }

  function rotateDocument90(dir: "cw" | "ccw" | "180") {
    if (!hasDocument) return;
    clearPreview();
    pushUndo(t("ie.transform.rotate"));
    const deg = dir === "cw" ? 90 : dir === "ccw" ? -90 : 180;
    const oldW = docWidth;
    const oldH = docHeight;
    layers = layers.map((layer) => {
      // Composite onto doc-sized canvas first so rotation pivots around document center cleanly
      const full = createBlankImage(oldW, oldH, 0x00000000);
      full.composite(layer.image, Math.round(layer.x), Math.round(layer.y));
      full.rotate(deg);
      return { ...layer, x: 0, y: 0, image: full };
    });
    if (dir !== "180") {
      docWidth = oldH;
      docHeight = oldW;
    }
    selection = null;
    cropRect = null;
    syncDimensionInputs();
    renderVersion += 1;
    recomposite();
  }

  function flipTarget(axis: "h" | "v", scope: "doc" | "layer") {
    if (!hasDocument) return;
    clearPreview();
    pushUndo(t("ie.transform.flip"));
    const opts = { horizontal: axis === "h", vertical: axis === "v" };
    if (scope === "layer" && activeLayer && !activeLayer.locked) {
      activeLayer.image.flip(opts);
      layers = [...layers];
    } else {
      layers = layers.map((layer) => {
        const full = createBlankImage(docWidth, docHeight, 0x00000000);
        full.composite(layer.image, Math.round(layer.x), Math.round(layer.y));
        full.flip(opts);
        return { ...layer, x: 0, y: 0, image: full };
      });
    }
    renderVersion += 1;
    recomposite();
  }

  function rotateActiveLayerCustom() {
    if (!activeLayer || activeLayer.locked || customAngle === 0) return;
    clearPreview();
    pushUndo(t("ie.transform.rotateLayer"));
    const prevW = activeLayer.image.width;
    const prevH = activeLayer.image.height;
    activeLayer.image.rotate(customAngle);
    activeLayer.x = Math.round(activeLayer.x - (activeLayer.image.width - prevW) / 2);
    activeLayer.y = Math.round(activeLayer.y - (activeLayer.image.height - prevH) / 2);
    layers = [...layers];
    renderVersion += 1;
    recomposite();
  }

  function skewActiveLayer() {
    if (!activeLayer || activeLayer.locked || (skewX === 0 && skewY === 0)) return;
    clearPreview();
    pushUndo(t("ie.transform.skew"));
    activeLayer.image.skew({ x: skewX, y: skewY });
    layers = [...layers];
    renderVersion += 1;
    recomposite();
  }

  function autocropActiveLayer() {
    if (!activeLayer || activeLayer.locked) return;
    clearPreview();
    pushUndo(t("ie.transform.autocrop"));
    const rect = activeLayer.image.autocropRect();
    if (rect.w > 0 && rect.h > 0) {
      activeLayer.image.crop(rect);
      activeLayer.x += rect.x;
      activeLayer.y += rect.y;
      layers = [...layers];
      renderVersion += 1;
      recomposite();
    }
  }

  // ---- Keyboard Shortcuts ----

  function onWindowKeyDown(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (exportModalOpen || newCanvasModalOpen) return;

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveProjectFile();
      return;
    }
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (mod) return;

    const key = e.key.toLowerCase();
    const matchedTool = TOOLS_LIST.find((tl) => tl.shortcut.toLowerCase() === key);
    if (matchedTool) {
      activeTool = matchedTool.id;
      return;
    }
    if (key === "x") {
      const tmp = fgColor;
      fgColor = bgColor;
      bgColor = tmp;
    } else if (key === "d") {
      fgColor = "#000000";
      bgColor = "#ffffff";
    } else if (key === "[") {
      brushSize = Math.max(1, brushSize - 2);
    } else if (key === "]") {
      brushSize = Math.min(200, brushSize + 2);
    } else if (key === "escape") {
      selection = null;
      cropRect = null;
      clearPreview();
    } else if ((key === "delete" || key === "backspace") && selection) {
      e.preventDefault();
      clearSelectionArea();
    } else if (key === "=" || key === "+") {
      zoom = Math.min(16, Math.round(zoom * 1.25 * 100) / 100);
    } else if (key === "-") {
      zoom = Math.max(0.1, Math.round((zoom / 1.25) * 100) / 100);
    } else if (key === "0") {
      fitZoom();
    }
  }
</script>

<svelte:window onkeydown={onWindowKeyDown} />

<input
  bind:this={openFileInput}
  type="file"
  accept={ACCEPTED_IMPORT_EXTENSIONS}
  class="sr-only"
  onchange={(e) => {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (f) openImageFile(f);
    (e.currentTarget as HTMLInputElement).value = "";
  }}
/>
<input
  bind:this={importLayerInput}
  type="file"
  accept={ACCEPTED_IMPORT_EXTENSIONS}
  class="sr-only"
  onchange={(e) => {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (f) importFileAsLayer(f);
    (e.currentTarget as HTMLInputElement).value = "";
  }}
/>
<input
  bind:this={fontFileInput}
  type="file"
  accept=".ttf,.otf,.woff"
  class="sr-only"
  onchange={(e) => {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (f) loadCustomFontFile(f);
    (e.currentTarget as HTMLInputElement).value = "";
  }}
/>

<div
  class="ie-studio"
  class:drag-over={isDragOver}
  ondragover={(e) => {
    e.preventDefault();
    isDragOver = true;
  }}
  ondragleave={() => (isDragOver = false)}
  ondrop={handleDrop}
  role="region"
  aria-label={t("tool.image-editor.name")}
>
  <!-- Top Command Bar -->
  <div class="ie-topbar">
    <div class="topbar-group">
      <button type="button" class="btn btn-sm" onclick={() => (newCanvasModalOpen = true)}>
        <Icon name="file-plus" size={14} />
        <span>{t("ie.action.new")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={() => openFileInput?.click()}>
        <Icon name="upload" size={14} />
        <span>{t("ie.action.open")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={() => importLayerInput?.click()} disabled={!hasDocument}>
        <Icon name="layers" size={14} />
        <span>{t("ie.layer.import")}</span>
      </button>
    </div>

    <div class="topbar-sep"></div>

    <div class="topbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={undo}
        disabled={undoStack.length === 0}
        title="{t('ie.action.undo')} (Ctrl+Z)"
      >
        <Icon name="undo" size={14} />
        <span class="hide-sm">{t("ie.action.undo")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={redo}
        disabled={redoStack.length === 0}
        title="{t('ie.action.redo')} (Ctrl+Shift+Z)"
      >
        <Icon name="redo" size={14} />
        <span class="hide-sm">{t("ie.action.redo")}</span>
      </button>
    </div>

    <div class="topbar-sep"></div>

    <div class="topbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => (zoom = Math.max(0.1, Math.round((zoom / 1.25) * 100) / 100))}
        disabled={!hasDocument}
        title={t("ie.zoom.out")}
      >
        <Icon name="zoom-out" size={14} />
      </button>
      <span class="zoom-label">{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => (zoom = Math.min(16, Math.round(zoom * 1.25 * 100) / 100))}
        disabled={!hasDocument}
        title={t("ie.zoom.in")}
      >
        <Icon name="zoom-in" size={14} />
      </button>
      <button type="button" class="btn btn-sm" onclick={fitZoom} disabled={!hasDocument}>
        {t("ie.zoom.fit")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => {
          zoom = 1;
          panX = 0;
          panY = 0;
        }}
        disabled={!hasDocument}
      >
        100%
      </button>
    </div>

    <div class="topbar-spacer"></div>

    <div class="topbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={saveProjectFile}
        disabled={!hasDocument || busy}
        title="{t('ie.action.save')} (Ctrl+S)"
      >
        <Icon name="save" size={14} />
        <span>{t("ie.action.save")}</span>
      </button>
      <button
        type="button"
        class="btn btn-primary btn-sm"
        onclick={() => {
          clearPreview();
          recomposite(false);
          exportModalOpen = true;
        }}
        disabled={!hasDocument}
      >
        <Icon name="download" size={14} />
        <span>{t("ie.action.export")}</span>
      </button>
    </div>
  </div>

  <!-- Contextual Tool Options Bar -->
  {#if hasDocument}
    <div class="ie-optionsbar">
      <span class="opt-tool-name">{t(`ie.tool.${activeTool}`)}</span>
      <span class="opt-divider"></span>

      {#if activeTool === "brush" || activeTool === "eraser"}
        <label class="opt-item">
          <span>{t("ie.opt.size")}</span>
          <input type="range" min="1" max="150" bind:value={brushSize} />
          <span class="mono">{brushSize}px</span>
        </label>
        {#if activeTool === "brush"}
          <label class="opt-item">
            <span>{t("ie.opt.opacity")}</span>
            <input type="range" min="1" max="100" bind:value={brushOpacity} />
            <span class="mono">{brushOpacity}%</span>
          </label>
        {:else}
          <label class="opt-item">
            <span>{t("ie.opt.hardness")}</span>
            <input type="range" min="0" max="100" bind:value={eraserHardness} />
            <span class="mono">{eraserHardness}%</span>
          </label>
        {/if}
      {:else if activeTool === "fill"}
        <label class="opt-item">
          <span>{t("ie.opt.tolerance")}</span>
          <input type="range" min="0" max="100" bind:value={fillTolerance} />
          <span class="mono">{fillTolerance}%</span>
        </label>
        <label class="opt-item">
          <span>{t("ie.opt.opacity")}</span>
          <input type="range" min="1" max="100" bind:value={brushOpacity} />
          <span class="mono">{brushOpacity}%</span>
        </label>
      {:else if activeTool === "gradient"}
        <div class="opt-item">
          <button
            type="button"
            class="btn btn-sm"
            class:active-pill={gradientType === "linear"}
            onclick={() => (gradientType = "linear")}
          >
            {t("ie.opt.linear")}
          </button>
          <button
            type="button"
            class="btn btn-sm"
            class:active-pill={gradientType === "radial"}
            onclick={() => (gradientType = "radial")}
          >
            {t("ie.opt.radial")}
          </button>
        </div>
        <label class="opt-item">
          <span>{t("ie.opt.opacity")}</span>
          <input type="range" min="1" max="100" bind:value={brushOpacity} />
          <span class="mono">{brushOpacity}%</span>
        </label>
      {:else if activeTool === "line" || activeTool === "rect" || activeTool === "ellipse"}
        {#if activeTool !== "line"}
          <label class="opt-check">
            <input type="checkbox" bind:checked={shapeFill} />
            <span>{t("ie.opt.fill")}</span>
          </label>
          <label class="opt-check">
            <input type="checkbox" bind:checked={shapeStroke} />
            <span>{t("ie.opt.stroke")}</span>
          </label>
        {/if}
        <label class="opt-item">
          <span>{t("ie.opt.strokeWidth")}</span>
          <input type="range" min="1" max="48" bind:value={shapeStrokeWidth} />
          <span class="mono">{shapeStrokeWidth}px</span>
        </label>
        {#if activeTool === "rect"}
          <label class="opt-item">
            <span>{t("ie.opt.radius")}</span>
            <input type="range" min="0" max="100" bind:value={shapeCornerRadius} />
            <span class="mono">{shapeCornerRadius}px</span>
          </label>
        {/if}
        <label class="opt-item">
          <span>{t("ie.opt.opacity")}</span>
          <input type="range" min="1" max="100" bind:value={brushOpacity} />
          <span class="mono">{brushOpacity}%</span>
        </label>
      {:else if activeTool === "select"}
        <div class="opt-num-group">
          <label class="opt-num">
            <span>X</span>
            <input
              type="number"
              class="opt-num-input"
              min="0"
              max={Math.max(0, docWidth - 1)}
              value={selection?.x ?? 0}
              oninput={(e) => updateSelectionField("x", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label class="opt-num">
            <span>Y</span>
            <input
              type="number"
              class="opt-num-input"
              min="0"
              max={Math.max(0, docHeight - 1)}
              value={selection?.y ?? 0}
              oninput={(e) => updateSelectionField("y", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label class="opt-num">
            <span>W</span>
            <input
              type="number"
              class="opt-num-input"
              min="1"
              max={docWidth}
              value={selection?.w ?? ""}
              placeholder={String(docWidth)}
              oninput={(e) => updateSelectionField("w", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label class="opt-num">
            <span>H</span>
            <input
              type="number"
              class="opt-num-input"
              min="1"
              max={docHeight}
              value={selection?.h ?? ""}
              placeholder={String(docHeight)}
              oninput={(e) => updateSelectionField("h", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
        </div>
        <button type="button" class="btn btn-sm" onclick={selectAllCanvas}>
          {t("ie.selection.selectAll")}
        </button>
        {#if selection}
          <button type="button" class="btn btn-sm" onclick={() => fillSelectionWith(fgColor)}>
            {t("ie.selection.fill")}
          </button>
          <button type="button" class="btn btn-sm" onclick={clearSelectionArea}>
            {t("ie.selection.clear")}
          </button>
          <button type="button" class="btn btn-sm" onclick={() => applyCrop(selection)}>
            {t("ie.selection.crop")}
          </button>
          <button type="button" class="btn btn-sm" onclick={() => (selection = null)}>
            {t("ie.selection.deselect")}
          </button>
        {/if}
      {:else if activeTool === "crop"}
        <div class="opt-num-group">
          <label class="opt-num">
            <span>X</span>
            <input
              type="number"
              class="opt-num-input"
              min="0"
              max={Math.max(0, docWidth - 1)}
              value={cropRect?.x ?? 0}
              oninput={(e) => updateCropField("x", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label class="opt-num">
            <span>Y</span>
            <input
              type="number"
              class="opt-num-input"
              min="0"
              max={Math.max(0, docHeight - 1)}
              value={cropRect?.y ?? 0}
              oninput={(e) => updateCropField("y", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label class="opt-num">
            <span>W</span>
            <input
              type="number"
              class="opt-num-input"
              min="1"
              max={docWidth}
              value={cropRect?.w ?? ""}
              placeholder={String(docWidth)}
              oninput={(e) => updateCropField("w", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label class="opt-num">
            <span>H</span>
            <input
              type="number"
              class="opt-num-input"
              min="1"
              max={docHeight}
              value={cropRect?.h ?? ""}
              placeholder={String(docHeight)}
              oninput={(e) => updateCropField("h", Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
        </div>
        {#if cropRect}
          <button type="button" class="btn btn-primary btn-sm" onclick={() => applyCrop(cropRect)}>
            {t("ie.common.apply")}
          </button>
          <button type="button" class="btn btn-sm" onclick={() => (cropRect = null)}>
            {t("ie.common.cancel")}
          </button>
        {:else}
          <span class="opt-hint">{t("ie.crop.hint")}</span>
        {/if}
      {:else if activeTool === "text"}
        <textarea
          bind:this={textInputEl}
          class="opt-text-input"
          rows="1"
          placeholder={t("ie.text.placeholder")}
          value={textDraft.text}
          oninput={(e) => updateActiveTextLayer({ text: (e.currentTarget as HTMLTextAreaElement).value })}
          onblur={() => recomposite(true)}
        ></textarea>
        <select
          class="opt-select"
          value={textDraft.fontFamily}
          onchange={(e) => {
            updateActiveTextLayer({ fontFamily: (e.currentTarget as HTMLSelectElement).value }, true);
            recomposite(true);
          }}
        >
          <option value="sans-serif">Sans-serif</option>
          <option value="serif">Serif</option>
          <option value="monospace">Monospace</option>
          <option value="cursive">Cursive</option>
          {#each customFontNames as fn}
            <option value={fn}>{fn} (TTF)</option>
          {/each}
        </select>
        <label class="opt-num">
          <span>{t("ie.opt.size")}</span>
          <input
            type="number"
            class="opt-num-input"
            min="8"
            max="300"
            value={textDraft.fontSize}
            oninput={(e) => updateActiveTextLayer({ fontSize: Number((e.currentTarget as HTMLInputElement).value) || 12 })}
            onchange={() => recomposite(true)}
          />
        </label>
        <button
          type="button"
          class="btn btn-sm"
          class:active-pill={textDraft.fontWeight === "bold"}
          onclick={() => {
            updateActiveTextLayer({ fontWeight: textDraft.fontWeight === "bold" ? "normal" : "bold" }, true);
            recomposite(true);
          }}
          title="Bold"
        >
          <strong>B</strong>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          class:active-pill={textDraft.fontStyle === "italic"}
          onclick={() => {
            updateActiveTextLayer({ fontStyle: textDraft.fontStyle === "italic" ? "normal" : "italic" }, true);
            recomposite(true);
          }}
          title="Italic"
        >
          <em>I</em>
        </button>
        <input
          type="color"
          class="opt-color-input"
          value={textDraft.color}
          title={t("ie.text.color")}
          oninput={(e) => updateActiveTextLayer({ color: (e.currentTarget as HTMLInputElement).value })}
          onchange={() => recomposite(true)}
        />
        <label class="opt-num" title={t("ie.text.stroke")}>
          <span>{t("ie.opt.stroke")}</span>
          <input
            type="number"
            class="opt-num-input opt-num-sm"
            min="0"
            max="20"
            value={textDraft.strokeWidth}
            oninput={(e) => updateActiveTextLayer({ strokeWidth: Number((e.currentTarget as HTMLInputElement).value) || 0 })}
            onchange={() => recomposite(true)}
          />
          {#if textDraft.strokeWidth > 0}
            <input
              type="color"
              class="opt-color-input"
              value={textDraft.strokeColor}
              oninput={(e) => updateActiveTextLayer({ strokeColor: (e.currentTarget as HTMLInputElement).value })}
              onchange={() => recomposite(true)}
            />
          {/if}
        </label>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => fontFileInput?.click()}
          title={t("ie.text.loadFontHint")}
        >
          + TTF
        </button>
        {#if !activeLayer?.textData}
          <button
            type="button"
            class="btn btn-primary btn-sm"
            onclick={() => createTextLayerAt(Math.round(docWidth * 0.15), Math.round(docHeight * 0.35))}
          >
            + {t("ie.text.addLayer")}
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-sm"
            onclick={rasterizeActiveTextLayer}
            title={t("ie.text.rasterizeHint")}
          >
            {t("ie.text.rasterize")}
          </button>
        {/if}
      {:else if activeTool === "move" && activeLayer}
        <span class="mono">{t("ie.layer.offset")}: ({activeLayer.x}, {activeLayer.y})</span>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            if (!activeLayer) return;
            pushUndo("Center layer");
            activeLayer.x = Math.round((docWidth - activeLayer.image.width) / 2);
            activeLayer.y = Math.round((docHeight - activeLayer.image.height) / 2);
            layers = [...layers];
            recomposite();
          }}
        >
          {t("ie.layer.center")}
        </button>
        <button type="button" class="btn btn-sm" onclick={fitLayerToCanvas}>
          {t("ie.layer.fitCanvas")}
        </button>
      {:else}
        <span class="opt-hint">{t("ie.opt.dragHint")}</span>
      {/if}
    </div>
  {/if}

  {#if errorMsg}
    <div class="ie-error-banner">
      <span>{errorMsg}</span>
      <button type="button" class="btn-icon" onclick={() => (errorMsg = "")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <!-- Main Workspace -->
  <div class="ie-workspace">
    <!-- Left Toolbox -->
    <aside class="ie-toolbox" aria-label={t("ie.toolbox.label")}>
      <div class="tool-grid">
        {#each TOOLS_LIST as tl (tl.id)}
          <button
            type="button"
            class="tool-btn"
            class:active={activeTool === tl.id}
            onclick={() => (activeTool = tl.id)}
            title="{t(tl.labelKey)} ({tl.shortcut})"
            aria-label={t(tl.labelKey)}
          >
            <Icon name={tl.icon} size={17} />
          </button>
        {/each}
      </div>

      <div class="color-dock">
        <div class="swatch-stack">
          <label class="swatch-bg" style="background: {bgColor}" title={t("ie.color.bg")}>
            <input type="color" bind:value={bgColor} />
          </label>
          <label class="swatch-fg" style="background: {fgColor}" title={t("ie.color.fg")}>
            <input type="color" bind:value={fgColor} />
          </label>
        </div>
        <div class="swatch-actions">
          <button
            type="button"
            class="mini-btn"
            title="{t('ie.color.swap')} (X)"
            onclick={() => {
              const tmp = fgColor;
              fgColor = bgColor;
              bgColor = tmp;
            }}
          >
            ⇄
          </button>
          <button
            type="button"
            class="mini-btn"
            title="{t('ie.color.reset')} (D)"
            onclick={() => {
              fgColor = "#000000";
              bgColor = "#ffffff";
            }}
          >
            ◐
          </button>
        </div>
      </div>
    </aside>

    <!-- Center Canvas Viewport -->
    <div class="ie-viewport" bind:this={viewportEl} onwheel={onViewportWheel}>
      {#if !hasDocument}
        <div class="ie-empty">
          <div class="empty-icon">
            <Icon name="layers" size={38} />
          </div>
          <h2>{t("ie.empty.title")}</h2>
          <p>{t("ie.empty.desc")}</p>
          <div class="empty-actions">
            <button type="button" class="btn btn-primary" onclick={() => openFileInput?.click()}>
              <Icon name="upload" size={15} />
              <span>{t("ie.action.open")}</span>
            </button>
            <button type="button" class="btn" onclick={() => (newCanvasModalOpen = true)}>
              <Icon name="file-plus" size={15} />
              <span>{t("ie.action.new")}</span>
            </button>
            <button type="button" class="btn" onclick={createSampleComposition}>
              <Icon name="sparkles" size={15} />
              <span>{t("ie.action.sample")}</span>
            </button>
          </div>
          <div class="format-badges">
            <span>PWIMG</span><span>PNG</span><span>JPEG</span><span>WebP</span><span>AVIF</span><span>JXL</span><span>JP2</span><span>GIF</span><span>BMP</span><span>TIFF</span><span>ICO</span><span>SVG</span>
          </div>
        </div>
      {:else}
        <div
          class="canvas-stage"
          style="transform: translate({panX}px, {panY}px); width: {docWidth * zoom}px; height: {docHeight * zoom}px;"
          class:cursor-move={activeTool === "move"}
          class:cursor-grab={activeTool === "pan"}
          class:cursor-crosshair={activeTool !== "move" && activeTool !== "pan"}
          onpointerdown={onStagePointerDown}
          onpointermove={onStagePointerMove}
          onpointerup={onStagePointerUp}
          onpointerleave={() => (cursorPos = null)}
        >
          <canvas
            bind:this={displayCanvasEl}
            class="display-canvas"
            class:pixelated={zoom >= 3}
          ></canvas>

          <!-- Selection overlay -->
          {#if selection && selection.w > 0 && selection.h > 0}
            <div
              class="selection-box"
              style="left: {selection.x * zoom}px; top: {selection.y * zoom}px; width: {selection.w * zoom}px; height: {selection.h * zoom}px;"
            ></div>
          {/if}

          <!-- Crop overlay -->
          {#if cropRect && cropRect.w > 0 && cropRect.h > 0}
            <div
              class="crop-box"
              style="left: {cropRect.x * zoom}px; top: {cropRect.y * zoom}px; width: {cropRect.w * zoom}px; height: {cropRect.h * zoom}px;"
            ></div>
          {/if}

          <!-- Live drag preview for line / rect / ellipse / gradient -->
          {#if dragState && (dragState.kind === "line" || dragState.kind === "gradient")}
            <svg class="drag-svg" viewBox="0 0 {docWidth} {docHeight}">
              <line
                x1={dragState.startX}
                y1={dragState.startY}
                x2={dragState.curX}
                y2={dragState.curY}
                stroke={fgColor}
                stroke-width={Math.max(1 / zoom, dragState.kind === "line" ? shapeStrokeWidth : 2 / zoom)}
                stroke-dasharray={dragState.kind === "gradient" ? `${4 / zoom} ${4 / zoom}` : undefined}
                stroke-linecap="round"
              />
            </svg>
          {:else if dragState && (dragState.kind === "rect" || dragState.kind === "ellipse")}
            {@const lx = Math.min(dragState.startX, dragState.curX)}
            {@const ly = Math.min(dragState.startY, dragState.curY)}
            {@const lw = Math.abs(dragState.curX - dragState.startX)}
            {@const lh = Math.abs(dragState.curY - dragState.startY)}
            <svg class="drag-svg" viewBox="0 0 {docWidth} {docHeight}">
              {#if dragState.kind === "rect"}
                <rect
                  x={lx}
                  y={ly}
                  width={lw}
                  height={lh}
                  rx={shapeCornerRadius}
                  fill={shapeFill ? fgColor : "none"}
                  fill-opacity={brushOpacity / 100}
                  stroke={shapeStroke ? bgColor : "none"}
                  stroke-width={shapeStrokeWidth}
                />
              {:else}
                <ellipse
                  cx={lx + lw / 2}
                  cy={ly + lh / 2}
                  rx={lw / 2}
                  ry={lh / 2}
                  fill={shapeFill ? fgColor : "none"}
                  fill-opacity={brushOpacity / 100}
                  stroke={shapeStroke ? bgColor : "none"}
                  stroke-width={shapeStrokeWidth}
                />
              {/if}
            </svg>
          {/if}
        </div>
      {/if}
    </div>

    <!-- Right Inspector Dock -->
    <aside class="ie-inspector">
      <div class="inspector-tabs">
        <button
          type="button"
          class:active={rightTab === "layers"}
          onclick={() => (rightTab = "layers")}
        >
          {t("ie.tab.layers")}
        </button>
        <button
          type="button"
          class:active={rightTab === "colors"}
          onclick={() => (rightTab = "colors")}
        >
          {t("ie.tab.colors")}
        </button>
        <button
          type="button"
          class:active={rightTab === "filters"}
          onclick={() => (rightTab = "filters")}
        >
          {t("ie.tab.filters")}
        </button>
        <button
          type="button"
          class:active={rightTab === "transform"}
          onclick={() => (rightTab = "transform")}
        >
          {t("ie.tab.transform")}
        </button>
      </div>

      <div class="inspector-body">
        {#if !hasDocument}
          <div class="inspector-empty">{t("ie.empty.inspectorHint")}</div>

        {:else if rightTab === "layers"}
          <!-- Active Layer Controls -->
          {#if activeLayer}
            <div class="panel-section">
              <div class="field-row">
                <label for="ie-blend-mode">{t("ie.layer.blendMode")}</label>
                <select
                  id="ie-blend-mode"
                  class="select-sm"
                  value={activeLayer.blendMode}
                  onchange={(e) => updateActiveLayerBlend((e.currentTarget as HTMLSelectElement).value as BlendMode)}
                >
                  {#each BLEND_MODES as bm}
                    <option value={bm.value}>{t(bm.labelKey)}</option>
                  {/each}
                </select>
              </div>
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.layer.opacity")}</span>
                  <span class="mono">{activeLayer.opacity}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={activeLayer.opacity}
                  oninput={(e) => updateActiveLayerOpacity(Number((e.currentTarget as HTMLInputElement).value))}
                  onchange={() => recomposite(true)}
                />
              </div>
            </div>
          {/if}

          <!-- Layer Stack List (top layer first) -->
          <div class="layer-list">
            {#each reversedLayers as layer, revIdx (layer.id)}
              {@const realIdx = layers.length - 1 - revIdx}
              <div
                class="layer-item"
                class:active={layer.id === activeLayerId}
                onclick={() => {
                  clearPreview();
                  activeLayerId = layer.id;
                }}
                role="button"
                tabindex="0"
                onkeydown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    clearPreview();
                    activeLayerId = layer.id;
                  }
                }}
              >
                <button
                  type="button"
                  class="layer-vis-btn"
                  class:off={!layer.visible}
                  onclick={(e) => {
                    e.stopPropagation();
                    toggleLayerVisible(layer.id);
                  }}
                  title={t("ie.layer.visibility")}
                >
                  <Icon name={layer.visible ? "eye" : "eye-off"} size={14} />
                </button>

                <LayerThumb image={layer.image} version={renderVersion} />

                <div class="layer-meta">
                  {#if renamingLayerId === layer.id}
                    <input
                      type="text"
                      class="rename-input"
                      bind:value={renameDraft}
                      onblur={commitRename}
                      onkeydown={(e) => {
                        if (e.key === "Enter") commitRename();
                        if (e.key === "Escape") renamingLayerId = null;
                      }}
                      onclick={(e) => e.stopPropagation()}
                    />
                  {:else}
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <span class="layer-name" ondblclick={() => startRename(layer)} title={layer.name}>
                      {#if layer.textData}<span class="text-layer-badge">T</span>{/if}{layer.name}
                    </span>
                  {/if}
                  <span class="layer-sub">
                    {layer.image.width}×{layer.image.height} · {layer.opacity}%
                  </span>
                </div>

                <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
                <div class="layer-mini-actions" onclick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    class="layer-act-btn"
                    class:locked={layer.locked}
                    onclick={() => toggleLayerLock(layer.id)}
                    title={t("ie.layer.lock")}
                  >
                    <Icon name={layer.locked ? "lock" : "unlock"} size={12} />
                  </button>
                  <button
                    type="button"
                    class="layer-act-btn"
                    disabled={realIdx === layers.length - 1}
                    onclick={() => moveLayerOrder(layer.id, "up")}
                    title={t("ie.layer.moveUp")}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="layer-act-btn"
                    disabled={realIdx === 0}
                    onclick={() => moveLayerOrder(layer.id, "down")}
                    title={t("ie.layer.moveDown")}
                  >
                    ↓
                  </button>
                </div>
              </div>
            {/each}
          </div>

          <!-- Layer Action Bar -->
          <div class="layer-footer-actions">
            <button type="button" class="btn btn-sm" onclick={addBlankLayer} title={t("ie.layer.new")}>
              + {t("ie.layer.new")}
            </button>
            <button type="button" class="btn btn-sm" onclick={duplicateActiveLayer} disabled={!activeLayer}>
              {t("ie.layer.duplicate")}
            </button>
            <button type="button" class="btn btn-sm" onclick={mergeLayerDown} disabled={activeLayerIndex <= 0}>
              {t("ie.layer.mergeDown")}
            </button>
            <button type="button" class="btn btn-sm" onclick={flattenAllLayers} disabled={layers.length <= 1}>
              {t("ie.layer.flatten")}
            </button>
            <button
              type="button"
              class="btn btn-sm btn-danger-soft"
              onclick={deleteActiveLayer}
              disabled={layers.length <= 1}
            >
              {t("common.delete")}
            </button>
          </div>

        {:else if rightTab === "colors"}
          <div class="panel-section">
            <span class="section-heading">{t("ie.color.quickOps")}</span>
            <div class="quick-grid">
              <button type="button" class="btn btn-sm" onclick={() => applyQuickColorOp("greyscale")}>
                {t("ie.color.greyscale")}
              </button>
              <button type="button" class="btn btn-sm" onclick={() => applyQuickColorOp("sepia")}>
                {t("ie.color.sepia")}
              </button>
              <button type="button" class="btn btn-sm" onclick={() => applyQuickColorOp("invert")}>
                {t("ie.color.invert")}
              </button>
              <button type="button" class="btn btn-sm" onclick={() => applyQuickColorOp("normalize")}>
                {t("ie.color.normalize")}
              </button>
            </div>
          </div>

          <div class="panel-section">
            <span class="section-heading">{t("ie.color.adjustments")}</span>

            <div class="slider-block">
              <div class="slider-top">
                <span>{t("ie.color.brightness")}</span>
                <span class="mono">{colorAdj.brightness}</span>
              </div>
              <input type="range" min="-100" max="100" bind:value={colorAdj.brightness} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span>{t("ie.color.contrast")}</span>
                <span class="mono">{colorAdj.contrast}</span>
              </div>
              <input type="range" min="-100" max="100" bind:value={colorAdj.contrast} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span>{t("ie.color.exposure")}</span>
                <span class="mono">{(colorAdj.exposure / 100).toFixed(2)} EV</span>
              </div>
              <input type="range" min="-200" max="200" bind:value={colorAdj.exposure} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span>{t("ie.color.hue")}</span>
                <span class="mono">{colorAdj.hue}°</span>
              </div>
              <input type="range" min="-180" max="180" bind:value={colorAdj.hue} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span>{t("ie.color.saturation")}</span>
                <span class="mono">{colorAdj.saturation}</span>
              </div>
              <input type="range" min="-100" max="100" bind:value={colorAdj.saturation} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span>{t("ie.color.vibrance")}</span>
                <span class="mono">{colorAdj.vibrance}</span>
              </div>
              <input type="range" min="-100" max="100" bind:value={colorAdj.vibrance} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span class="ch-r">{t("ie.color.red")}</span>
                <span class="mono">{colorAdj.red}</span>
              </div>
              <input type="range" min="-100" max="100" bind:value={colorAdj.red} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span class="ch-g">{t("ie.color.green")}</span>
                <span class="mono">{colorAdj.green}</span>
              </div>
              <input type="range" min="-100" max="100" bind:value={colorAdj.green} oninput={scheduleColorPreview} />
            </div>

            <div class="slider-block">
              <div class="slider-top">
                <span class="ch-b">{t("ie.color.blue")}</span>
                <span class="mono">{colorAdj.blue}</span>
              </div>
              <input type="range" min="-100" max="100" bind:value={colorAdj.blue} oninput={scheduleColorPreview} />
            </div>

            <div class="apply-row">
              <button type="button" class="btn btn-sm" onclick={resetColorAdjustments} disabled={!hasColorChanges}>
                {t("common.reset")}
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                onclick={commitColorAdjustments}
                disabled={!hasColorChanges || !activeLayer || activeLayer.locked}
              >
                {t("ie.common.apply")}
              </button>
            </div>
          </div>

        {:else if rightTab === "filters"}
          <div class="panel-section">
            <label class="field-col">
              <span class="section-heading">{t("ie.filter.select")}</span>
              <select
                class="select-sm"
                bind:value={filterParams.kind}
                onchange={() => clearPreview()}
              >
                {#each FILTER_LIST as f}
                  <option value={f.id}>{t(f.labelKey)}</option>
                {/each}
              </select>
            </label>

            {#if filterParams.kind === "blur" || filterParams.kind === "gaussian" || filterParams.kind === "median" || filterParams.kind === "pixelate" || filterParams.kind === "roundCorners" || filterParams.kind === "border"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.radius")}</span>
                  <span class="mono">{filterParams.radius}px</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max={filterParams.kind === "median" ? 10 : filterParams.kind === "roundCorners" ? 150 : 40}
                  bind:value={filterParams.radius}
                />
              </div>
            {/if}

            {#if filterParams.kind === "sharpen"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.amount")}</span>
                  <span class="mono">{filterParams.amount.toFixed(1)}</span>
                </div>
                <input type="range" min="0.2" max="4" step="0.1" bind:value={filterParams.amount} />
              </div>
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.radius")}</span>
                  <span class="mono">{filterParams.radius}px</span>
                </div>
                <input type="range" min="0.5" max="10" step="0.5" bind:value={filterParams.radius} />
              </div>
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.thresholdVal")}</span>
                  <span class="mono">{filterParams.threshold}</span>
                </div>
                <input type="range" min="0" max="64" bind:value={filterParams.threshold} />
              </div>
            {/if}

            {#if filterParams.kind === "bilateral"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.radius")}</span>
                  <span class="mono">{filterParams.radius}</span>
                </div>
                <input type="range" min="1" max="6" bind:value={filterParams.radius} />
              </div>
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.opt.tolerance")}</span>
                  <span class="mono">{filterParams.tolerance}</span>
                </div>
                <input type="range" min="5" max="120" bind:value={filterParams.tolerance} />
              </div>
            {/if}

            {#if filterParams.kind === "grain"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.amount")}</span>
                  <span class="mono">{filterParams.amount}</span>
                </div>
                <input type="range" min="1" max="80" bind:value={filterParams.amount} />
              </div>
            {/if}

            {#if filterParams.kind === "fisheye"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.strength")}</span>
                  <span class="mono">{filterParams.amount.toFixed(2)}</span>
                </div>
                <input type="range" min="1.1" max="3.5" step="0.05" bind:value={filterParams.amount} />
              </div>
            {/if}

            {#if filterParams.kind === "threshold"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.thresholdVal")}</span>
                  <span class="mono">{filterParams.threshold}</span>
                </div>
                <input type="range" min="0" max="255" bind:value={filterParams.threshold} />
              </div>
            {/if}

            {#if filterParams.kind === "posterize" || filterParams.kind === "quantize"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.levels")}</span>
                  <span class="mono">{filterParams.levels}</span>
                </div>
                <input
                  type="range"
                  min="2"
                  max={filterParams.kind === "quantize" ? 64 : 24}
                  bind:value={filterParams.levels}
                />
              </div>
            {/if}

            {#if filterParams.kind === "morphology"}
              <div class="field-row">
                <span>{t("ie.filter.morphOp")}</span>
                <select class="select-sm" bind:value={filterParams.morphOp}>
                  <option value="erode">Erode</option>
                  <option value="dilate">Dilate</option>
                  <option value="open">Open</option>
                  <option value="close">Close</option>
                </select>
              </div>
              <div class="slider-block">
                <div class="slider-top">
                  <span>{t("ie.filter.radius")}</span>
                  <span class="mono">{filterParams.radius}px</span>
                </div>
                <input type="range" min="1" max="6" bind:value={filterParams.radius} />
              </div>
            {/if}

            {#if filterParams.kind === "convolute"}
              <div class="field-row">
                <span>{t("ie.filter.kernel")}</span>
                <select class="select-sm" bind:value={filterParams.convPreset}>
                  <option value="emboss">Emboss</option>
                  <option value="edge">Edge Detect</option>
                  <option value="sharpen">Sharpen 3×3</option>
                  <option value="ridge">Ridge</option>
                  <option value="blur3x3">Smooth 3×3</option>
                </select>
              </div>
            {/if}

            {#if filterParams.kind === "border" || filterParams.kind === "boxShadow"}
              <div class="field-row">
                <span>{t("ie.filter.color")}</span>
                <input type="color" bind:value={filterParams.color} />
              </div>
            {/if}

            {#if filterParams.kind === "boxShadow"}
              <div class="slider-block">
                <div class="slider-top">
                  <span>Blur</span>
                  <span class="mono">{filterParams.radius}px</span>
                </div>
                <input type="range" min="0" max="48" bind:value={filterParams.radius} />
              </div>
              <div class="dims-row">
                <label class="field-col">
                  <span>X</span>
                  <input type="number" class="input-sm" bind:value={filterParams.offsetX} />
                </label>
                <label class="field-col">
                  <span>Y</span>
                  <input type="number" class="input-sm" bind:value={filterParams.offsetY} />
                </label>
              </div>
            {/if}

            <div class="apply-row">
              <button type="button" class="btn btn-sm" onclick={previewCurrentFilter} disabled={busy}>
                {t("ie.common.preview")}
              </button>
              <button type="button" class="btn btn-sm" onclick={clearPreview} disabled={!previewLayerImg}>
                {t("common.reset")}
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                onclick={commitCurrentFilter}
                disabled={busy || !activeLayer || activeLayer.locked}
              >
                {t("ie.common.apply")}
              </button>
            </div>
          </div>

        {:else if rightTab === "transform"}
          <!-- Quick Rotate & Flip -->
          <div class="panel-section">
            <span class="section-heading">{t("ie.transform.quick")}</span>
            <div class="quick-grid">
              <button type="button" class="btn btn-sm" onclick={() => rotateDocument90("ccw")}>
                <Icon name="rotate-ccw" size={13} /> 90°
              </button>
              <button type="button" class="btn btn-sm" onclick={() => rotateDocument90("cw")}>
                <Icon name="rotate-cw" size={13} /> 90°
              </button>
              <button type="button" class="btn btn-sm" onclick={() => flipTarget("h", "doc")}>
                <Icon name="flip-h" size={13} /> {t("ie.transform.flipH")}
              </button>
              <button type="button" class="btn btn-sm" onclick={() => flipTarget("v", "doc")}>
                <Icon name="flip-v" size={13} /> {t("ie.transform.flipV")}
              </button>
            </div>
          </div>

          <!-- Resize Document -->
          <div class="panel-section">
            <span class="section-heading">{t("ie.transform.resizeImage")}</span>
            <div class="dims-row">
              <label class="field-col">
                <span>W</span>
                <input
                  type="number"
                  class="input-sm"
                  min="1"
                  max="8192"
                  value={resizeW}
                  onchange={(e) => onResizeWChange(Number((e.currentTarget as HTMLInputElement).value))}
                />
              </label>
              <button
                type="button"
                class="btn btn-sm lock-btn"
                onclick={() => (resizeLock = !resizeLock)}
                title={t("ie.transform.lockAspect")}
              >
                <Icon name={resizeLock ? "lock" : "unlock"} size={13} />
              </button>
              <label class="field-col">
                <span>H</span>
                <input
                  type="number"
                  class="input-sm"
                  min="1"
                  max="8192"
                  value={resizeH}
                  onchange={(e) => onResizeHChange(Number((e.currentTarget as HTMLInputElement).value))}
                />
              </label>
            </div>
            <select class="select-sm" bind:value={resizeStrategy}>
              <option value={ResizeStrategy.BICUBIC}>Bicubic</option>
              <option value={ResizeStrategy.BILINEAR}>Bilinear</option>
              <option value={ResizeStrategy.BEZIER}>Bezier</option>
              <option value={ResizeStrategy.HERMITE}>Hermite</option>
              <option value={ResizeStrategy.NEAREST_NEIGHBOR}>Nearest Neighbor</option>
            </select>
            <button type="button" class="btn btn-primary btn-sm" onclick={applyResizeDocument}>
              {t("ie.transform.resizeImage")}
            </button>
          </div>

          <!-- Canvas Size -->
          <div class="panel-section">
            <span class="section-heading">{t("ie.transform.canvasSize")}</span>
            <div class="dims-row">
              <label class="field-col">
                <span>W</span>
                <input type="number" class="input-sm" min="1" max="8192" bind:value={canvasNewW} />
              </label>
              <label class="field-col">
                <span>H</span>
                <input type="number" class="input-sm" min="1" max="8192" bind:value={canvasNewH} />
              </label>
            </div>
            <div class="anchor-row">
              <div class="anchor-grid">
                {#each ANCHORS as a}
                  <button
                    type="button"
                    class="anchor-cell"
                    class:active={canvasAnchor === a}
                    onclick={() => (canvasAnchor = a)}
                    aria-label={a}
                  ></button>
                {/each}
              </div>
              <button type="button" class="btn btn-sm" onclick={applyCanvasSize}>
                {t("ie.common.apply")}
              </button>
            </div>
          </div>

          <!-- Layer Rotate / Skew / Autocrop -->
          <div class="panel-section">
            <span class="section-heading">{t("ie.transform.layerTools")}</span>
            <div class="inline-action">
              <input type="number" class="input-sm" min="-360" max="360" bind:value={customAngle} />
              <span class="mono">°</span>
              <button type="button" class="btn btn-sm" onclick={rotateActiveLayerCustom}>
                {t("ie.transform.rotateLayer")}
              </button>
            </div>
            <div class="inline-action">
              <input type="number" class="input-sm" min="-60" max="60" bind:value={skewX} title="Skew X" />
              <input type="number" class="input-sm" min="-60" max="60" bind:value={skewY} title="Skew Y" />
              <button type="button" class="btn btn-sm" onclick={skewActiveLayer}>
                {t("ie.transform.skew")}
              </button>
            </div>
            <div class="quick-grid">
              <button type="button" class="btn btn-sm" onclick={() => flipTarget("h", "layer")}>
                {t("ie.transform.flipLayerH")}
              </button>
              <button type="button" class="btn btn-sm" onclick={autocropActiveLayer}>
                {t("ie.transform.autocrop")}
              </button>
            </div>
          </div>

          <!-- Histogram & Dominant Palette -->
          <HistogramView
            {histogram}
            {palette}
            onpickcolor={(hex) => (fgColor = hex)}
          />
        {/if}
      </div>
    </aside>
  </div>

  <!-- Bottom Status Bar -->
  <div class="ie-statusbar">
    <div class="status-left">
      {#if hasDocument}
        <span class="mono">{docWidth} × {docHeight} px</span>
        <span>·</span>
        <span>{t("ie.tab.layers")}: {layers.length}</span>
        {#if cursorPos}
          <span>·</span>
          <span class="mono">X: {cursorPos.x}, Y: {cursorPos.y}</span>
        {/if}
        {#if selection}
          <span>·</span>
          <span class="mono">Sel: {selection.w}×{selection.h}</span>
        {/if}
      {:else}
        <span>{t("ie.status.ready")}</span>
      {/if}
    </div>
    <div class="status-right">
      {#if busy}
        <span class="busy-pill">{statusMsg || t("ie.status.processing")}</span>
      {/if}
      <span class="engine-badge">Jimp Pure JS + WASM</span>
    </div>
  </div>
</div>

<ExportModal
  open={exportModalOpen}
  image={compositedImage}
  fileNameBase={docName}
  onclose={() => (exportModalOpen = false)}
/>

<NewCanvasModal
  open={newCanvasModalOpen}
  onclose={() => (newCanvasModalOpen = false)}
  oncreate={createNewDocument}
/>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  .ie-studio {
    display: flex;
    flex-direction: column;
    height: calc(100vh - 165px);
    min-height: 540px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
    position: relative;
  }

  .ie-studio.drag-over {
    outline: 2px dashed var(--primary);
    outline-offset: -3px;
  }

  /* Top Bar */
  .ie-topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .topbar-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .topbar-sep {
    width: 1px;
    height: 20px;
    background: var(--border-strong);
  }

  .topbar-spacer {
    flex: 1;
  }

  .zoom-label {
    font-family: var(--font-mono);
    font-size: 12px;
    min-width: 44px;
    text-align: center;
    color: var(--text-secondary);
  }

  /* Tool Options Bar */
  .ie-optionsbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 6px 12px;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    min-height: 36px;
  }

  .opt-tool-name {
    font-weight: 600;
    color: var(--primary);
  }

  .opt-divider {
    width: 1px;
    height: 16px;
    background: var(--border);
  }

  .opt-item {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
  }

  .opt-item input[type="range"] {
    width: 90px;
  }

  .opt-check {
    display: flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
    color: var(--text-secondary);
  }

  .opt-hint {
    color: var(--text-muted);
  }

  .opt-num-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .opt-num {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--text-secondary);
    font-weight: 600;
  }

  .opt-num-input {
    width: 64px;
    padding: 3px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .opt-num-input:focus {
    outline: none;
    border-color: var(--primary);
    background: var(--bg-elevated);
  }

  .opt-num-sm {
    width: 48px;
  }

  .opt-text-input {
    width: 170px;
    min-height: 26px;
    max-height: 60px;
    padding: 3px 7px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    font-size: 12px;
    line-height: 1.35;
    resize: horizontal;
  }

  .opt-text-input:focus {
    outline: none;
    border-color: var(--primary);
    background: var(--bg-elevated);
  }

  .opt-select {
    padding: 3px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    font-size: 12px;
  }

  .opt-color-input {
    width: 26px;
    height: 24px;
    padding: 1px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-elevated);
    cursor: pointer;
  }

  .text-layer-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    margin-right: 5px;
    border-radius: 3px;
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 10px;
    font-weight: 700;
    vertical-align: middle;
  }

  .active-pill {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .ie-error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 12px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
    border-bottom: 1px solid var(--border);
  }

  /* Workspace 3-Column Layout */
  .ie-workspace {
    flex: 1;
    display: grid;
    grid-template-columns: 54px minmax(0, 1fr) 286px;
    min-height: 0;
  }

  /* Left Toolbox */
  .ie-toolbox {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    padding: 8px 6px;
    background: var(--bg-subtle);
    border-right: 1px solid var(--border);
    overflow-y: auto;
  }

  .tool-grid {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .tool-btn {
    width: 38px;
    height: 34px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.12s, color 0.12s, border-color 0.12s;
  }

  .tool-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .tool-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: var(--primary);
  }

  .color-dock {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .swatch-stack {
    position: relative;
    width: 36px;
    height: 36px;
  }

  .swatch-fg,
  .swatch-bg {
    position: absolute;
    width: 24px;
    height: 24px;
    border-radius: 5px;
    border: 2px solid var(--bg-elevated);
    box-shadow: 0 0 0 1px var(--border-strong);
    cursor: pointer;
    overflow: hidden;
  }

  .swatch-fg {
    top: 0;
    left: 0;
    z-index: 2;
  }

  .swatch-bg {
    bottom: 0;
    right: 0;
    z-index: 1;
  }

  .swatch-fg input,
  .swatch-bg input {
    opacity: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
  }

  .swatch-actions {
    display: flex;
    gap: 4px;
  }

  .mini-btn {
    width: 20px;
    height: 20px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-elevated);
    font-size: 11px;
    line-height: 1;
    color: var(--text-secondary);
  }

  .mini-btn:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  /* Center Viewport */
  .ie-viewport {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background:
      radial-gradient(circle at center, var(--bg) 0%, var(--bg-subtle) 100%);
    user-select: none;
  }

  .canvas-stage {
    position: relative;
    box-shadow: var(--shadow-lg);
    background-image:
      linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
      linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
    background-size: 16px 16px;
    background-position:
      0 0,
      0 8px,
      8px -8px,
      -8px 0;
    background-color: #f8fafc;
    touch-action: none;
  }

  .canvas-stage.cursor-move {
    cursor: move;
  }
  .canvas-stage.cursor-grab {
    cursor: grab;
  }
  .canvas-stage.cursor-crosshair {
    cursor: crosshair;
  }

  .display-canvas {
    width: 100%;
    height: 100%;
    display: block;
  }

  .display-canvas.pixelated {
    image-rendering: pixelated;
  }

  .selection-box {
    position: absolute;
    pointer-events: none;
    border: 1.5px dashed #38bdf8;
    box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.5);
    background: rgba(56, 189, 248, 0.08);
  }

  .crop-box {
    position: absolute;
    pointer-events: none;
    border: 2px solid #f59e0b;
    box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.45);
  }

  .drag-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  /* Empty State */
  .ie-empty {
    text-align: center;
    max-width: 480px;
    padding: 32px 24px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .empty-icon {
    width: 68px;
    height: 68px;
    border-radius: 16px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .ie-empty h2 {
    margin: 0;
    font-size: 18px;
  }

  .ie-empty p {
    margin: 0;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 4px;
  }

  .format-badges {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 5px;
    margin-top: 8px;
  }

  .format-badges span {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    color: var(--text-muted);
  }

  /* Right Inspector */
  .ie-inspector {
    display: flex;
    flex-direction: column;
    border-left: 1px solid var(--border);
    background: var(--bg-elevated);
    min-height: 0;
  }

  .inspector-tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .inspector-tabs button {
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    padding: 9px 4px;
    font-size: 12px;
    font-weight: 500;
    color: var(--text-secondary);
    transition: color 0.12s, border-color 0.12s;
  }

  .inspector-tabs button.active {
    color: var(--primary);
    border-bottom-color: var(--primary);
    background: var(--bg-elevated);
    font-weight: 600;
  }

  .inspector-body {
    flex: 1;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .inspector-empty {
    padding: 32px 12px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
  }

  .panel-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .section-heading {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .field-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }

  .field-col {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    flex: 1;
  }

  .select-sm,
  .input-sm {
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    font-size: 12px;
    width: 100%;
    min-width: 0;
  }

  .slider-block {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .slider-top {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .slider-block input[type="range"] {
    width: 100%;
  }

  .ch-r {
    color: #ef4444;
    font-weight: 600;
  }
  .ch-g {
    color: #22c55e;
    font-weight: 600;
  }
  .ch-b {
    color: #3b82f6;
    font-weight: 600;
  }

  /* Layers List */
  .layer-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    flex: 1;
    min-height: 120px;
  }

  .layer-item {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    cursor: pointer;
    transition: border-color 0.12s, background 0.12s;
  }

  .layer-item.active {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .layer-vis-btn {
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .layer-vis-btn.off {
    opacity: 0.4;
  }

  .layer-meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .layer-name {
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .layer-sub {
    font-size: 10px;
    font-family: var(--font-mono);
    color: var(--text-muted);
  }

  .rename-input {
    width: 100%;
    font-size: 12px;
    padding: 2px 4px;
    border: 1px solid var(--primary);
    border-radius: 3px;
    background: var(--bg-elevated);
  }

  .layer-mini-actions {
    display: flex;
    gap: 2px;
    flex-shrink: 0;
  }

  .layer-act-btn {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 11px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .layer-act-btn.locked {
    color: var(--warning);
    border-color: var(--warning);
  }

  .layer-act-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .layer-footer-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding-top: 4px;
    border-top: 1px solid var(--border);
  }

  .btn-danger-soft {
    color: var(--danger);
  }

  .quick-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .apply-row {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 4px;
  }

  .dims-row {
    display: flex;
    align-items: flex-end;
    gap: 6px;
  }

  .lock-btn {
    height: 30px;
    padding: 0 8px;
  }

  .anchor-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .anchor-grid {
    display: grid;
    grid-template-columns: repeat(3, 18px);
    gap: 3px;
  }

  .anchor-cell {
    width: 18px;
    height: 18px;
    border: 1px solid var(--border-strong);
    border-radius: 3px;
    background: var(--bg-elevated);
    padding: 0;
  }

  .anchor-cell.active {
    background: var(--primary);
    border-color: var(--primary);
  }

  .inline-action {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .inline-action .input-sm {
    width: 68px;
    flex: none;
  }

  /* Bottom Status Bar */
  .ie-statusbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 5px 12px;
    font-size: 11px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border-top: 1px solid var(--border);
  }

  .status-left,
  .status-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .busy-pill {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .engine-badge {
    font-family: var(--font-mono);
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .mono {
    font-family: var(--font-mono);
    font-size: 11px;
  }

  @media (max-width: 960px) {
    .ie-studio {
      height: auto;
      min-height: 760px;
    }

    .ie-workspace {
      grid-template-columns: 48px minmax(0, 1fr);
      grid-template-rows: minmax(380px, 1fr) auto;
    }

    .ie-inspector {
      grid-column: 1 / -1;
      border-left: none;
      border-top: 1px solid var(--border);
      max-height: 360px;
    }

    .hide-sm {
      display: none;
    }
  }
</style>

<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { themeStore } from "../../lib/theme/theme.svelte";
  import {
    BAND_WIDTHS,
    computeOccupiedRange,
    getAllowedChannels,
    getBandChannels,
    isChannelDfs,
    type ChannelWidth,
    type CountryRegDomain,
    type OccupiedRange,
    type WifiBand,
  } from "./wifi-data";
  import {
    AP_COLORS,
    type APConflict,
    type CanvasSettings,
    type WifiAP,
  } from "./wifi-types";

  interface Props {
    aps: WifiAP[];
    band: WifiBand;
    country: CountryRegDomain;
    ranges: Map<string, OccupiedRange>;
    conflicts: APConflict[];
    selectedApId: string | null;
    canvasSettings: CanvasSettings;
    compact?: boolean;
    onSelectAp: (id: string | null) => void;
    onUpdateAp: (id: string, updater: (ap: WifiAP) => WifiAP) => void;
    onDeleteAp: (id: string) => void;
    onAddApAt: (x: number, y: number) => void;
    onUpdateCanvasSettings: (patch: Partial<CanvasSettings>) => void;
  }

  let {
    aps,
    band,
    country,
    ranges,
    conflicts,
    selectedApId,
    canvasSettings,
    compact = false,
    onSelectAp,
    onUpdateAp,
    onDeleteAp,
    onAddApAt,
    onUpdateCanvasSettings,
  }: Props = $props();

  let containerEl: HTMLDivElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();

  // Viewport transform: screenX = offsetX + worldX * scale
  let scale = $state(26); // px per meter
  let offsetX = $state(60);
  let offsetY = $state(40);
  let placeMode = $state(false);
  let canvasWidth = $state(720);
  let canvasHeight = $state(440);

  let systemDark = $state(
    typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)").matches : false,
  );
  let isDark = $derived(themeStore.mode === "dark" || (themeStore.mode === "system" && systemDark));

  let selectedAp = $derived(aps.find((a) => a.id === selectedApId) ?? null);

  // Drag state
  type DragKind = "none" | "pan" | "move-ap" | "resize-radius";
  let dragKind: DragKind = "none";
  let dragApId = "";
  let dragStartScreenX = 0;
  let dragStartScreenY = 0;
  let dragOriginX = 0;
  let dragOriginY = 0;
  let hoveredCursor = $state<"default" | "grab" | "grabbing" | "ew-resize" | "crosshair">("default");

  function worldToScreen(wx: number, wy: number): { sx: number; sy: number } {
    return {
      sx: offsetX + wx * scale,
      sy: offsetY + wy * scale,
    };
  }

  function screenToWorld(sx: number, sy: number): { wx: number; wy: number } {
    return {
      wx: (sx - offsetX) / scale,
      wy: (sy - offsetY) / scale,
    };
  }

  function hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace("#", "");
    const r = parseInt(clean.slice(0, 2), 16) || 37;
    const g = parseInt(clean.slice(2, 4), 16) || 99;
    const b = parseInt(clean.slice(4, 6), 16) || 235;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function fitView() {
    if (aps.length === 0) {
      scale = 26;
      offsetX = 60;
      offsetY = 40;
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const ap of aps) {
      const r = ap.radios[band].enabled ? ap.radios[band].radiusM : 3;
      minX = Math.min(minX, ap.x - r);
      maxX = Math.max(maxX, ap.x + r);
      minY = Math.min(minY, ap.y - r);
      maxY = Math.max(maxY, ap.y + r);
    }
    const spanX = Math.max(10, maxX - minX);
    const spanY = Math.max(8, maxY - minY);
    const pad = 48;
    const nextScale = Math.max(
      10,
      Math.min(52, Math.min((canvasWidth - pad * 2) / spanX, (canvasHeight - pad * 2) / spanY)),
    );
    scale = Math.round(nextScale * 10) / 10;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    offsetX = canvasWidth / 2 - cx * scale;
    offsetY = canvasHeight / 2 - cy * scale;
  }

  function drawCanvas() {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvasWidth;
    const h = canvasHeight;
    if (canvasEl.width !== Math.round(w * dpr) || canvasEl.height !== Math.round(h * dpr)) {
      canvasEl.width = Math.round(w * dpr);
      canvasEl.height = Math.round(h * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = isDark ? "#0d1424" : "#f8fafc";
    ctx.fillRect(0, 0, w, h);

    // Metric grid
    if (canvasSettings.showGrid) {
      const minorStep = scale >= 18 ? 1 : 2; // meters
      const majorStep = 5; // meters
      const startWX = Math.floor(-offsetX / scale / minorStep) * minorStep;
      const endWX = Math.ceil((w - offsetX) / scale / minorStep) * minorStep;
      const startWY = Math.floor(-offsetY / scale / minorStep) * minorStep;
      const endWY = Math.ceil((h - offsetY) / scale / minorStep) * minorStep;

      ctx.lineWidth = 1;
      for (let gx = startWX; gx <= endWX; gx += minorStep) {
        const sx = Math.round(offsetX + gx * scale) + 0.5;
        const isMajor = gx % majorStep === 0;
        ctx.strokeStyle = isMajor
          ? isDark
            ? "rgba(148, 163, 184, 0.18)"
            : "rgba(100, 116, 139, 0.22)"
          : isDark
            ? "rgba(148, 163, 184, 0.07)"
            : "rgba(100, 116, 139, 0.09)";
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
        ctx.stroke();
      }
      for (let gy = startWY; gy <= endWY; gy += minorStep) {
        const sy = Math.round(offsetY + gy * scale) + 0.5;
        const isMajor = gy % majorStep === 0;
        ctx.strokeStyle = isMajor
          ? isDark
            ? "rgba(148, 163, 184, 0.18)"
            : "rgba(100, 116, 139, 0.22)"
          : isDark
            ? "rgba(148, 163, 184, 0.07)"
            : "rgba(100, 116, 139, 0.09)";
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
        ctx.stroke();
      }
    }

    // 1) Draw coverage circles first (back layer)
    for (const ap of aps) {
      const radio = ap.radios[band];
      if (!radio.enabled) continue;
      const { sx, sy } = worldToScreen(ap.x, ap.y);
      const rPx = radio.radiusM * scale;
      const range = ranges.get(ap.id);
      const isSelected = ap.id === selectedApId;

      // Radial gradient fill
      const grad = ctx.createRadialGradient(sx, sy, 2, sx, sy, rPx);
      grad.addColorStop(0, hexToRgba(ap.color, isDark ? 0.34 : 0.26));
      grad.addColorStop(0.55, hexToRgba(ap.color, isDark ? 0.17 : 0.13));
      grad.addColorStop(1, hexToRgba(ap.color, isDark ? 0.04 : 0.03));

      ctx.beginPath();
      ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // Concentric signal strength rings
      if (canvasSettings.showRings) {
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = hexToRgba(ap.color, isDark ? 0.32 : 0.28);
        for (const frac of [0.45, 0.75]) {
          ctx.beginPath();
          ctx.arc(sx, sy, rPx * frac, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Outer coverage border
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
      if (range && !range.isAllowed) {
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 2;
      } else {
        ctx.strokeStyle = hexToRgba(ap.color, isSelected ? 0.95 : 0.55);
        ctx.lineWidth = isSelected ? 2 : 1.25;
      }
      ctx.stroke();
      ctx.restore();

      // Resize handle on selected AP
      if (isSelected) {
        const hx = sx + rPx;
        const hy = sy;
        ctx.beginPath();
        ctx.arc(hx, hy, 6, 0, Math.PI * 2);
        ctx.fillStyle = isDark ? "#111827" : "#ffffff";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = ap.color;
        ctx.stroke();

        // Radius readout near handle
        ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillStyle = isDark ? "#cbd5e1" : "#334155";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(`${radio.radiusM.toFixed(1)}m`, hx + 9, hy);
      }
    }

    // 2) Draw interference links between spatially + spectrally overlapping APs
    if (canvasSettings.showInterference) {
      const apById = new Map(aps.map((a) => [a.id, a]));
      for (const c of conflicts) {
        if (!c.spatialOverlap) continue;
        const a = apById.get(c.apAId);
        const b = apById.get(c.apBId);
        if (!a || !b) continue;
        const pA = worldToScreen(a.x, a.y);
        const pB = worldToScreen(b.x, b.y);

        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = c.samePrimary ? "#ef4444" : "#f59e0b";
        ctx.beginPath();
        ctx.moveTo(pA.sx, pA.sy);
        ctx.lineTo(pB.sx, pB.sy);
        ctx.stroke();
        ctx.restore();

        // Midpoint badge
        const mx = (pA.sx + pB.sx) / 2;
        const my = (pA.sy + pB.sy) / 2;
        const text = `⚡ ${c.overlapMhz}M`;
        ctx.font = "700 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        const tw = ctx.measureText(text).width + 10;
        ctx.fillStyle = c.samePrimary ? "#dc2626" : "#d97706";
        ctx.beginPath();
        ctx.roundRect(mx - tw / 2, my - 9, tw, 18, 9);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, mx, my + 0.5);
      }
    }

    // 3) Draw AP nodes & labels (top layer)
    for (const ap of aps) {
      const radio = ap.radios[band];
      const range = ranges.get(ap.id);
      const { sx, sy } = worldToScreen(ap.x, ap.y);
      const isSelected = ap.id === selectedApId;

      ctx.save();
      if (!radio.enabled) ctx.globalAlpha = 0.45;

      // Selection halo
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(sx, sy, 18, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(ap.color, 0.25);
        ctx.fill();
      }

      // Node circle
      ctx.beginPath();
      ctx.arc(sx, sy, 12, 0, Math.PI * 2);
      ctx.fillStyle = ap.color;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isDark ? "#0f172a" : "#ffffff";
      ctx.stroke();

      // Inner WiFi dot
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();

      // Label card below node
      const labelTitle = ap.name || "AP";
      const labelSub = radio.enabled
        ? `Ch ${radio.channel} · ${radio.width}M${range?.usesDfs ? " · DFS" : ""}${range && !range.isAllowed ? " · !" : ""}`
        : t("wifi.bandDisabled");

      ctx.font = "600 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      const w1 = ctx.measureText(labelTitle).width;
      ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      const w2 = ctx.measureText(labelSub).width;
      const boxW = Math.max(w1, w2) + 14;
      const boxH = 32;
      const bx = sx - boxW / 2;
      const by = sy + 16;

      ctx.fillStyle = isDark ? "rgba(17, 24, 39, 0.9)" : "rgba(255, 255, 255, 0.92)";
      ctx.strokeStyle = isSelected
        ? ap.color
        : range && !range.isAllowed
          ? "#ef4444"
          : range?.usesDfs
            ? "#d97706"
            : isDark
              ? "#334155"
              : "#cbd5e1";
      ctx.lineWidth = isSelected ? 1.5 : 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.font = "600 11.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      ctx.fillStyle = isDark ? "#f1f5f9" : "#0f172a";
      ctx.fillText(labelTitle, sx, by + 4);

      ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillStyle =
        range && !range.isAllowed
          ? "#ef4444"
          : range?.usesDfs
            ? isDark
              ? "#fbbf24"
              : "#d97706"
            : isDark
              ? "#94a3b8"
              : "#475569";
      ctx.fillText(labelSub, sx, by + 18);

      ctx.restore();
    }

    // 4) Scale ruler in bottom-left
    const rulerMeters = scale >= 35 ? 2 : scale >= 16 ? 5 : 10;
    const rulerPx = rulerMeters * scale;
    const rx = 16;
    const ry = h - 18;
    ctx.save();
    ctx.strokeStyle = isDark ? "#94a3b8" : "#475569";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rx, ry - 4);
    ctx.lineTo(rx, ry);
    ctx.lineTo(rx + rulerPx, ry);
    ctx.lineTo(rx + rulerPx, ry - 4);
    ctx.stroke();
    ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillStyle = isDark ? "#cbd5e1" : "#334155";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(`${rulerMeters} m`, rx + rulerPx / 2, ry - 5);
    ctx.restore();

    ctx.restore();
  }

  function getPointerPos(e: PointerEvent | MouseEvent | WheelEvent): { sx: number; sy: number } {
    if (!canvasEl) return { sx: 0, sy: 0 };
    const rect = canvasEl.getBoundingClientRect();
    return {
      sx: e.clientX - rect.left,
      sy: e.clientY - rect.top,
    };
  }

  function hitTestResizeHandle(sx: number, sy: number): WifiAP | null {
    if (!selectedAp) return null;
    const radio = selectedAp.radios[band];
    if (!radio.enabled) return null;
    const { sx: ax, sy: ay } = worldToScreen(selectedAp.x, selectedAp.y);
    const hx = ax + radio.radiusM * scale;
    const hy = ay;
    if (Math.hypot(sx - hx, sy - hy) <= 12) return selectedAp;
    return null;
  }

  function hitTestAp(sx: number, sy: number): WifiAP | null {
    // Check from top (last drawn) to bottom
    for (let i = aps.length - 1; i >= 0; i--) {
      const ap = aps[i];
      const { sx: ax, sy: ay } = worldToScreen(ap.x, ap.y);
      if (Math.hypot(sx - ax, sy - ay) <= 18) return ap;
    }
    return null;
  }

  function handlePointerDown(e: PointerEvent) {
    if (!canvasEl) return;
    const { sx, sy } = getPointerPos(e);

    if (placeMode && e.button === 0) {
      const { wx, wy } = screenToWorld(sx, sy);
      const snapX = canvasSettings.snapToGrid ? Math.round(wx * 2) / 2 : Math.round(wx * 10) / 10;
      const snapY = canvasSettings.snapToGrid ? Math.round(wy * 2) / 2 : Math.round(wy * 10) / 10;
      onAddApAt(snapX, snapY);
      placeMode = false;
      return;
    }

    const resizeTarget = hitTestResizeHandle(sx, sy);
    if (resizeTarget && e.button === 0) {
      dragKind = "resize-radius";
      dragApId = resizeTarget.id;
      canvasEl.setPointerCapture(e.pointerId);
      hoveredCursor = "ew-resize";
      return;
    }

    const hitAp = hitTestAp(sx, sy);
    if (hitAp && e.button === 0) {
      onSelectAp(hitAp.id);
      dragKind = "move-ap";
      dragApId = hitAp.id;
      dragStartScreenX = sx;
      dragStartScreenY = sy;
      dragOriginX = hitAp.x;
      dragOriginY = hitAp.y;
      canvasEl.setPointerCapture(e.pointerId);
      hoveredCursor = "grabbing";
      return;
    }

    // Pan canvas
    dragKind = "pan";
    dragStartScreenX = sx;
    dragStartScreenY = sy;
    dragOriginX = offsetX;
    dragOriginY = offsetY;
    canvasEl.setPointerCapture(e.pointerId);
    hoveredCursor = "grabbing";
  }

  function handlePointerMove(e: PointerEvent) {
    const { sx, sy } = getPointerPos(e);

    if (dragKind === "move-ap" && dragApId) {
      const dx = (sx - dragStartScreenX) / scale;
      const dy = (sy - dragStartScreenY) / scale;
      let nx = dragOriginX + dx;
      let ny = dragOriginY + dy;
      if (canvasSettings.snapToGrid) {
        nx = Math.round(nx * 2) / 2;
        ny = Math.round(ny * 2) / 2;
      } else {
        nx = Math.round(nx * 10) / 10;
        ny = Math.round(ny * 10) / 10;
      }
      onUpdateAp(dragApId, (prev) => ({ ...prev, x: nx, y: ny }));
      return;
    }

    if (dragKind === "resize-radius" && dragApId) {
      const target = aps.find((a) => a.id === dragApId);
      if (target) {
        const { sx: ax, sy: ay } = worldToScreen(target.x, target.y);
        const distM = Math.hypot(sx - ax, sy - ay) / scale;
        const clamped = Math.max(1.5, Math.min(40, Math.round(distM * 2) / 2));
        onUpdateAp(dragApId, (prev) => ({
          ...prev,
          radios: {
            ...prev.radios,
            [band]: { ...prev.radios[band], radiusM: clamped },
          },
        }));
      }
      return;
    }

    if (dragKind === "pan") {
      offsetX = dragOriginX + (sx - dragStartScreenX);
      offsetY = dragOriginY + (sy - dragStartScreenY);
      return;
    }

    // Hover cursor feedback
    if (placeMode) {
      hoveredCursor = "crosshair";
    } else if (hitTestResizeHandle(sx, sy)) {
      hoveredCursor = "ew-resize";
    } else if (hitTestAp(sx, sy)) {
      hoveredCursor = "grab";
    } else {
      hoveredCursor = "default";
    }
  }

  function handlePointerUp(e: PointerEvent) {
    if (dragKind !== "none" && canvasEl?.hasPointerCapture(e.pointerId)) {
      canvasEl.releasePointerCapture(e.pointerId);
    }
    dragKind = "none";
    dragApId = "";
    hoveredCursor = placeMode ? "crosshair" : "default";
  }

  function handleDoubleClick(e: MouseEvent) {
    const { sx, sy } = getPointerPos(e);
    if (hitTestAp(sx, sy)) return;
    const { wx, wy } = screenToWorld(sx, sy);
    const nx = canvasSettings.snapToGrid ? Math.round(wx * 2) / 2 : Math.round(wx * 10) / 10;
    const ny = canvasSettings.snapToGrid ? Math.round(wy * 2) / 2 : Math.round(wy * 10) / 10;
    onAddApAt(nx, ny);
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    const { sx, sy } = getPointerPos(e);
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextScale = Math.max(8, Math.min(80, scale * factor));
    const ratio = nextScale / scale;
    offsetX = sx - (sx - offsetX) * ratio;
    offsetY = sy - (sy - offsetY) * ratio;
    scale = nextScale;
  }

  function zoomBy(factor: number) {
    const cx = canvasWidth / 2;
    const cy = canvasHeight / 2;
    const nextScale = Math.max(8, Math.min(80, scale * factor));
    const ratio = nextScale / scale;
    offsetX = cx - (cx - offsetX) * ratio;
    offsetY = cy - (cy - offsetY) * ratio;
    scale = nextScale;
  }

  // Re-render canvas whenever any reactive dependency changes
  $effect(() => {
    void aps;
    void band;
    void ranges;
    void conflicts;
    void selectedApId;
    void canvasSettings;
    void scale;
    void offsetX;
    void offsetY;
    void canvasWidth;
    void canvasHeight;
    void isDark;
    drawCanvas();
  });

  let resizeObserver: ResizeObserver | null = null;
  let mediaQuery: MediaQueryList | null = null;
  function handleThemeChange(e: MediaQueryListEvent) {
    systemDark = e.matches;
  }

  onMount(() => {
    if (containerEl) {
      resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const rect = entry.contentRect;
          if (rect.width > 0 && rect.height > 0) {
            canvasWidth = Math.round(rect.width);
            canvasHeight = Math.round(rect.height);
          }
        }
      });
      resizeObserver.observe(containerEl);
      const rect = containerEl.getBoundingClientRect();
      if (rect.width > 0) canvasWidth = Math.round(rect.width);
      if (rect.height > 0) canvasHeight = Math.round(rect.height);
    }
    if (typeof window !== "undefined") {
      mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      mediaQuery.addEventListener("change", handleThemeChange);
    }
    // Fit initial APs nicely
    setTimeout(() => fitView(), 0);
  });

  onDestroy(() => {
    resizeObserver?.disconnect();
    mediaQuery?.removeEventListener("change", handleThemeChange);
  });

  const BANDS: { id: WifiBand; label: string }[] = [
    { id: "2.4g", label: "2.4 GHz" },
    { id: "5g", label: "5 GHz" },
    { id: "6g", label: "6 GHz" },
  ];
</script>

<div class="canvas-layout" class:compact>
  <div class="canvas-main panel">
    <!-- Canvas Toolbar -->
    <div class="canvas-toolbar">
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={placeMode}
        onclick={() => (placeMode = !placeMode)}
      >
        <Icon name="plus" size={13} />
        <span>{placeMode ? t("wifi.canvas.clickToPlace") : t("wifi.canvas.placeAp")}</span>
      </button>

      <label class="checkbox-label mini-chk">
        <input
          type="checkbox"
          checked={canvasSettings.showGrid}
          onchange={(e) => onUpdateCanvasSettings({ showGrid: (e.currentTarget as HTMLInputElement).checked })}
        />
        <span>{t("wifi.canvas.grid")}</span>
      </label>

      <label class="checkbox-label mini-chk">
        <input
          type="checkbox"
          checked={canvasSettings.snapToGrid}
          onchange={(e) => onUpdateCanvasSettings({ snapToGrid: (e.currentTarget as HTMLInputElement).checked })}
        />
        <span>{t("wifi.canvas.snap")}</span>
      </label>

      <label class="checkbox-label mini-chk">
        <input
          type="checkbox"
          checked={canvasSettings.showRings}
          onchange={(e) => onUpdateCanvasSettings({ showRings: (e.currentTarget as HTMLInputElement).checked })}
        />
        <span>{t("wifi.canvas.rings")}</span>
      </label>

      <label class="checkbox-label mini-chk">
        <input
          type="checkbox"
          checked={canvasSettings.showInterference}
          onchange={(e) => onUpdateCanvasSettings({ showInterference: (e.currentTarget as HTMLInputElement).checked })}
        />
        <span>{t("wifi.canvas.interference")}</span>
      </label>

      <div class="toolbar-spacer"></div>

      <div class="zoom-controls">
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => zoomBy(0.85)} title={t("wifi.canvas.zoomOut")}>
          <Icon name="zoom-out" size={14} />
        </button>
        <span class="zoom-label mono">{Math.round((scale / 26) * 100)}%</span>
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => zoomBy(1.18)} title={t("wifi.canvas.zoomIn")}>
          <Icon name="zoom-in" size={14} />
        </button>
        <button type="button" class="btn btn-sm btn-ghost" onclick={fitView}>
          {t("wifi.canvas.fitView")}
        </button>
      </div>
    </div>

    <!-- Canvas Surface -->
    <div class="canvas-stage" bind:this={containerEl}>
      <canvas
        bind:this={canvasEl}
        style="width: {canvasWidth}px; height: {canvasHeight}px; cursor: {hoveredCursor};"
        onpointerdown={handlePointerDown}
        onpointermove={handlePointerMove}
        onpointerup={handlePointerUp}
        onpointercancel={handlePointerUp}
        ondblclick={handleDoubleClick}
        onwheel={handleWheel}
      ></canvas>
      <div class="canvas-hint">{t("wifi.canvas.hint")}</div>
    </div>
  </div>

  <!-- Inspector Panel -->
  <aside class="inspector panel">
    {#if selectedAp}
      <div class="insp-header">
        <div class="insp-title-row">
          <span class="insp-dot" style="background: {selectedAp.color}"></span>
          <input
            type="text"
            class="input insp-name"
            value={selectedAp.name}
            aria-label={t("wifi.apName")}
            oninput={(e) => {
              const val = (e.currentTarget as HTMLInputElement).value;
              onUpdateAp(selectedAp!.id, (prev) => ({ ...prev, name: val }));
            }}
          />
          <button
            type="button"
            class="btn btn-sm btn-danger"
            title={t("common.delete")}
            onclick={() => onDeleteAp(selectedAp!.id)}
          >
            <Icon name="trash" size={13} />
          </button>
        </div>

        <div class="color-row">
          {#each AP_COLORS as color}
            <button
              type="button"
              class="swatch-btn"
              class:active={selectedAp.color === color}
              style="background: {color}"
              aria-label={color}
              onclick={() => onUpdateAp(selectedAp!.id, (prev) => ({ ...prev, color }))}
            ></button>
          {/each}
        </div>
      </div>

      <!-- Position -->
      <div class="insp-section">
        <div class="field-label">{t("wifi.inspector.position")}</div>
        <div class="pos-grid">
          <label class="pos-field">
            <span>X (m)</span>
            <input
              type="number"
              step="0.5"
              class="input mono"
              value={selectedAp.x}
              onchange={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(v)) onUpdateAp(selectedAp!.id, (prev) => ({ ...prev, x: v }));
              }}
            />
          </label>
          <label class="pos-field">
            <span>Y (m)</span>
            <input
              type="number"
              step="0.5"
              class="input mono"
              value={selectedAp.y}
              onchange={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(v)) onUpdateAp(selectedAp!.id, (prev) => ({ ...prev, y: v }));
              }}
            />
          </label>
        </div>
      </div>

      <!-- Per-band radio settings -->
      <div class="insp-section">
        <div class="field-label">{t("wifi.inspector.radios")}</div>
        <div class="radio-cards">
          {#each BANDS as b (b.id)}
            {@const r = selectedAp.radios[b.id]}
            {@const bChs = getBandChannels(b.id)}
            {@const bAllowed = getAllowedChannels(country, b.id)}
            {@const bRange = r.enabled ? computeOccupiedRange(country, b.id, r.channel, r.width) : null}
            <div class="radio-card" class:active-band={b.id === band} class:radio-off={!r.enabled}>
              <div class="radio-card-head">
                <label class="checkbox-label radio-band-label">
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    onchange={(e) => {
                      const checked = (e.currentTarget as HTMLInputElement).checked;
                      onUpdateAp(selectedAp!.id, (prev) => ({
                        ...prev,
                        radios: {
                          ...prev.radios,
                          [b.id]: { ...prev.radios[b.id], enabled: checked },
                        },
                      }));
                    }}
                  />
                  <span>{b.label}</span>
                </label>
                <div class="radio-badges">
                  {#if bRange && !bRange.isAllowed}
                    <span class="badge badge-danger">{t("wifi.unavailableShort")}</span>
                  {:else if bRange?.usesDfs}
                    <span class="badge badge-warning">DFS</span>
                  {/if}
                </div>
              </div>

              <div class="radio-controls">
                <select
                  class="mini-sel"
                  value={r.enabled ? r.channel : 0}
                  onchange={(e) => {
                    const ch = Number((e.currentTarget as HTMLSelectElement).value);
                    onUpdateAp(selectedAp!.id, (prev) => ({
                      ...prev,
                      radios: {
                        ...prev.radios,
                        [b.id]:
                          ch === 0
                            ? { ...prev.radios[b.id], enabled: false }
                            : { ...prev.radios[b.id], enabled: true, channel: ch },
                      },
                    }));
                  }}
                >
                  <option value={0}>{t("wifi.channelNone")}</option>
                  {#each bChs as ch (ch.channel)}
                    <option value={ch.channel}>
                      Ch {ch.channel}{!bAllowed.has(ch.channel) ? ` [${t("wifi.unavailableShort")}]` : isChannelDfs(country, b.id, ch.channel) ? " [DFS]" : ""}
                    </option>
                  {/each}
                </select>

                <select
                  class="mini-sel w-sel"
                  value={r.width}
                  disabled={!r.enabled}
                  onchange={(e) => {
                    const w = Number((e.currentTarget as HTMLSelectElement).value) as ChannelWidth;
                    onUpdateAp(selectedAp!.id, (prev) => ({
                      ...prev,
                      radios: {
                        ...prev.radios,
                        [b.id]: { ...prev.radios[b.id], width: w },
                      },
                    }));
                  }}
                >
                  {#each BAND_WIDTHS[b.id] as w (w)}
                    <option value={w}>{w} MHz</option>
                  {/each}
                </select>
              </div>

              {#if r.enabled}
                <label class="radius-row">
                  <span>{t("wifi.inspector.radius")}: <strong class="mono">{r.radiusM.toFixed(1)} m</strong></span>
                  <input
                    type="range"
                    min="2"
                    max="30"
                    step="0.5"
                    value={r.radiusM}
                    oninput={(e) => {
                      const v = Number((e.currentTarget as HTMLInputElement).value);
                      onUpdateAp(selectedAp!.id, (prev) => ({
                        ...prev,
                        radios: {
                          ...prev.radios,
                          [b.id]: { ...prev.radios[b.id], radiusM: v },
                        },
                      }));
                    }}
                  />
                </label>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {:else}
      <div class="insp-empty">
        <Icon name="wifi" size={28} />
        <p>{t("wifi.inspector.empty")}</p>
      </div>
    {/if}
  </aside>
</div>

<style>
  .canvas-layout {
    display: grid;
    grid-template-columns: 1fr 290px;
    gap: 14px;
    align-items: stretch;
  }

  .canvas-layout.compact {
    grid-template-columns: 1fr 265px;
  }

  @media (max-width: 960px) {
    .canvas-layout,
    .canvas-layout.compact {
      grid-template-columns: 1fr;
    }
  }

  .canvas-main {
    padding: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  .canvas-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .mini-chk {
    font-size: 12px;
  }

  .zoom-controls {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .zoom-label {
    font-size: 11.5px;
    color: var(--text-muted);
    min-width: 40px;
    text-align: center;
  }

  .canvas-stage {
    position: relative;
    flex: 1;
    min-height: 440px;
    overflow: hidden;
    touch-action: none;
  }

  .compact .canvas-stage {
    min-height: 360px;
  }

  .canvas-stage canvas {
    display: block;
  }

  .canvas-hint {
    position: absolute;
    right: 10px;
    bottom: 8px;
    font-size: 11px;
    color: var(--text-muted);
    background: color-mix(in srgb, var(--bg-elevated) 82%, transparent);
    padding: 2px 8px;
    border-radius: 4px;
    pointer-events: none;
  }

  .inspector {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px;
  }

  .insp-header {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .insp-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .insp-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .insp-name {
    padding: 5px 8px;
    font-weight: 600;
    font-size: 13px;
  }

  .color-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .swatch-btn {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid transparent;
    padding: 0;
  }

  .swatch-btn.active {
    border-color: var(--text);
    transform: scale(1.1);
  }

  .insp-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .pos-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .pos-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .pos-field input {
    padding: 4px 7px;
    font-size: 12px;
  }

  .radio-cards {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .radio-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .radio-card.active-band {
    border-color: var(--primary);
    background: color-mix(in srgb, var(--primary-soft) 28%, var(--bg));
  }

  .radio-card.radio-off {
    opacity: 0.7;
  }

  .radio-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .radio-band-label {
    font-weight: 600;
    font-size: 12.5px;
    color: var(--text);
  }

  .radio-badges {
    display: flex;
    gap: 4px;
  }

  .radio-controls {
    display: flex;
    gap: 5px;
  }

  .mini-sel {
    flex: 1;
    min-width: 0;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    padding: 4px 6px;
    font-size: 11.5px;
    font-family: var(--font-mono);
  }

  .w-sel {
    flex: 0 0 76px;
  }

  .radius-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .radius-row input[type="range"] {
    width: 100%;
    accent-color: var(--primary);
  }

  .insp-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 8px;
    color: var(--text-muted);
    padding: 24px 12px;
    font-size: 13px;
  }
</style>

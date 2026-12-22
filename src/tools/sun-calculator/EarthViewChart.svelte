<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatLat, formatLng } from "./solar-engine";
  import { WORLD_LAND_POLYGONS } from "./world-land";

  interface Props {
    lat: number;
    lng: number;
    locationName: string;
    subsolar: { lat: number; lng: number };
    sublunar: { lat: number; lng: number };
    moonFraction: number;
    isPlaying: boolean;
    onTogglePlay: () => void;
  }

  let {
    lat,
    lng,
    locationName,
    subsolar,
    sublunar,
    moonFraction,
    isPlaying,
    onTogglePlay,
  }: Props = $props();

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  // Interactive camera state (camera looks at Earth from above (viewLat, viewLng))
  let viewLng = $state(116);
  let viewLat = $state(24);
  let zoom = $state(0.95);
  let initializedCamera = false;

  let isDragging = $state(false);
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartLng = 0;
  let dragStartLat = 0;

  let containerEl = $state<HTMLDivElement | null>(null);
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let canvasW = $state(680);
  let canvasH = $state(390);

  // Offscreen shading buffer for pixel-accurate day/night terminator & twilight
  let shadeCanvas: HTMLCanvasElement | null = null;
  let shadeCtx: CanvasRenderingContext2D | null = null;
  const SHADE_SIZE = 180;

  // Deterministic cosmic starfield
  const STARS = Array.from({ length: 110 }, (_, i) => {
    const s1 = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    const s2 = Math.sin(i * 39.346 + 11.135) * 24634.6345;
    const s3 = Math.sin(i * 73.156 + 45.789) * 19283.4712;
    return {
      x: s1 - Math.floor(s1),
      y: s2 - Math.floor(s2),
      r: 0.55 + (s3 - Math.floor(s3)) * 1.15,
      a: 0.25 + ((s1 * 7) - Math.floor(s1 * 7)) * 0.65,
    };
  });

  // Initialize camera centered on user's selected location on first mount
  $effect(() => {
    if (!initializedCamera) {
      viewLng = lng;
      viewLat = Math.max(-65, Math.min(65, lat * 0.75));
      initializedCamera = true;
    }
  });

  function focusLocation() {
    viewLng = lng;
    viewLat = Math.max(-75, Math.min(75, lat));
    zoom = 1.05;
  }

  function focusSunlit() {
    viewLng = subsolar.lng;
    viewLat = Math.max(-60, Math.min(60, subsolar.lat));
    zoom = 0.95;
  }

  function focusOverview() {
    // Tilt from slightly above & offset from subsolar so Sun, Earth, Moon & terminator are all clear
    viewLng = ((((subsolar.lng + 55) + 180) % 360) + 360) % 360 - 180;
    viewLat = 26;
    zoom = 0.78;
  }

  function adjustZoom(delta: number) {
    zoom = Math.max(0.65, Math.min(2.1, Number((zoom + delta).toFixed(2))));
  }

  function handlePointerDown(e: PointerEvent) {
    if ((e.target as HTMLElement)?.closest("button")) return;
    isDragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartLng = viewLng;
    dragStartLat = viewLat;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: PointerEvent) {
    if (!isDragging) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    const sensitivity = 0.42 / Math.max(0.7, zoom);
    viewLng = dragStartLng - dx * sensitivity;
    viewLat = Math.max(-85, Math.min(85, dragStartLat + dy * sensitivity));
  }

  function handlePointerUp(e: PointerEvent) {
    if (!isDragging) return;
    isDragging = false;
    try {
      (e.currentTarget as Element).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    const step = e.deltaY > 0 ? -0.1 : 0.1;
    adjustZoom(step);
  }

  // 3D Vector Math in ECEF: +x = (0, 90°E), +y = North Pole, +z = (0, 0°E)
  type Vec3 = { x: number; y: number; z: number };

  function latLngToVec3(latDeg: number, lngDeg: number): Vec3 {
    const la = latDeg * DEG2RAD;
    const lo = lngDeg * DEG2RAD;
    const cosLa = Math.cos(la);
    return {
      x: cosLa * Math.sin(lo),
      y: Math.sin(la),
      z: cosLa * Math.cos(lo),
    };
  }

  function toCameraSpace(v: Vec3, vLngDeg: number, vLatDeg: number): Vec3 {
    const lo = vLngDeg * DEG2RAD;
    const la = vLatDeg * DEG2RAD;
    const cosLo = Math.cos(lo);
    const sinLo = Math.sin(lo);
    const cosLa = Math.cos(la);
    const sinLa = Math.sin(la);

    // Rotate around Y by -viewLng
    const x1 = v.x * cosLo - v.z * sinLo;
    const z1 = v.x * sinLo + v.z * cosLo;
    const y1 = v.y;

    // Rotate around X by +viewLat
    const y2 = y1 * cosLa - z1 * sinLa;
    const z2 = y1 * sinLa + z1 * cosLa;

    return { x: x1, y: y2, z: z2 };
  }

  function cross(a: Vec3, b: Vec3): Vec3 {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function normalize(v: Vec3): Vec3 {
    const len = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  // Sun-Earth-Moon elongation angle (degrees)
  let elongationDeg = $derived.by(() => {
    const s = latLngToVec3(subsolar.lat, subsolar.lng);
    const m = latLngToVec3(sublunar.lat, sublunar.lng);
    const dot = Math.max(-1, Math.min(1, s.x * m.x + s.y * m.y + s.z * m.z));
    return Math.acos(dot) * RAD2DEG;
  });

  function drawScene() {
    if (!canvasEl) return;
    const rawCtx = canvasEl.getContext("2d");
    if (!rawCtx) return;
    const ctx: CanvasRenderingContext2D = rawCtx;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvasW;
    const h = canvasH;
    if (canvasEl.width !== Math.round(w * dpr) || canvasEl.height !== Math.round(h * dpr)) {
      canvasEl.width = Math.round(w * dpr);
      canvasEl.height = Math.round(h * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Deep space backdrop + starfield
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bgGrad.addColorStop(0, "#0f1c38");
    bgGrad.addColorStop(0.55, "#091022");
    bgGrad.addColorStop(1, "#040712");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    for (const st of STARS) {
      ctx.fillStyle = `rgba(226, 232, 240, ${st.a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const cx = w * 0.5;
    const cy = h * 0.5;
    const baseR = Math.min(w, h) * 0.285;
    const R = baseR * zoom;

    const sunWorld = latLngToVec3(subsolar.lat, subsolar.lng);
    const moonWorld = latLngToVec3(sublunar.lat, sublunar.lng);
    const locWorld = latLngToVec3(lat, lng);

    const sunCam = toCameraSpace(sunWorld, viewLng, viewLat);
    const moonCam = toCameraSpace(moonWorld, viewLng, viewLat);
    const locCam = toCameraSpace(locWorld, viewLng, viewLat);

    // Compute Sun & Moon 3D screen positions around Earth
    const sunOrbitR = R * 2.1;
    const moonOrbitR = R * 1.56;

    const sunScreen = {
      x: cx + sunCam.x * sunOrbitR,
      y: cy - sunCam.y * sunOrbitR,
      z: sunCam.z,
    };
    const moonScreen = {
      x: cx + moonCam.x * moonOrbitR,
      y: cy - moonCam.y * moonOrbitR,
      z: moonCam.z,
    };

    // Build Moon's 3D orbital plane basis (contains moonWorld and tilted with lunar inclination)
    const northPole: Vec3 = { x: 0, y: 1, z: 0 };
    const orbitU = normalize(moonWorld);
    let orbitNormal = cross(orbitU, northPole);
    if (Math.hypot(orbitNormal.x, orbitNormal.y, orbitNormal.z) < 0.05) {
      orbitNormal = { x: 1, y: 0, z: 0 };
    }
    orbitNormal = normalize(orbitNormal);
    const orbitV = normalize(cross(orbitNormal, orbitU));

    function drawMoonOrbitHalf(front: boolean) {
      const steps = 96;
      ctx.save();
      ctx.strokeStyle = front ? "rgba(165, 180, 252, 0.55)" : "rgba(129, 140, 248, 0.22)";
      ctx.lineWidth = front ? 1.4 : 1.1;
      ctx.setLineDash([4, 4]);
      let drawing = false;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        const ptWorld: Vec3 = {
          x: orbitU.x * ct + orbitV.x * st,
          y: orbitU.y * ct + orbitV.y * st,
          z: orbitU.z * ct + orbitV.z * st,
        };
        const ptCam = toCameraSpace(ptWorld, viewLng, viewLat);
        const isFront = ptCam.z >= 0;
        const sx = cx + ptCam.x * moonOrbitR;
        const sy = cy - ptCam.y * moonOrbitR;
        if (isFront === front) {
          if (!drawing) {
            ctx.moveTo(sx, sy);
            drawing = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    function drawSunObject() {
      // Clamp visual sun orb slightly inside canvas bounds with an indicator ray if zoomed in
      const pad = 28;
      const sx = Math.max(pad, Math.min(w - pad, sunScreen.x));
      const sy = Math.max(pad, Math.min(h - pad, sunScreen.y));

      // Dashed sunlight vector from Sun toward Earth center
      ctx.save();
      ctx.strokeStyle = "rgba(251, 191, 36, 0.42)";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(cx + sunCam.x * R, cy - sunCam.y * R);
      ctx.stroke();
      ctx.restore();

      // Sun outer glow
      const glowR = Math.max(24, Math.min(44, R * 0.36));
      const g = ctx.createRadialGradient(sx, sy, 4, sx, sy, glowR);
      g.addColorStop(0, "rgba(254, 240, 138, 0.95)");
      g.addColorStop(0.35, "rgba(245, 158, 11, 0.55)");
      g.addColorStop(1, "rgba(245, 158, 11, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Sun core
      const coreR = Math.max(9, Math.min(15, R * 0.13));
      const cg = ctx.createRadialGradient(sx - 2, sy - 2, 1, sx, sy, coreR);
      cg.addColorStop(0, "#fef9c3");
      cg.addColorStop(0.6, "#fbbf24");
      cg.addColorStop(1, "#ea580c");
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(sx, sy, coreR, 0, Math.PI * 2);
      ctx.fill();

      // Label
      ctx.save();
      ctx.font = "600 11.5px var(--font-sans, sans-serif)";
      ctx.textAlign = "center";
      ctx.fillStyle = "#fde68a";
      ctx.fillText(`☀ ${t("sun.earth.sunLabel")}`, sx, sy + coreR + 14);
      ctx.restore();
    }

    function drawMoonObject() {
      const pad = 24;
      const mx = Math.max(pad, Math.min(w - pad, moonScreen.x));
      const my = Math.max(pad, Math.min(h - pad, moonScreen.y));
      const mr = Math.max(8, Math.min(13, R * 0.11));

      // Subtle line from Earth center to Moon
      ctx.save();
      ctx.strokeStyle = "rgba(165, 180, 252, 0.35)";
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(mx, my);
      ctx.stroke();
      ctx.restore();

      // Moon halo
      const mg = ctx.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 2.2);
      mg.addColorStop(0, "rgba(165, 180, 252, 0.35)");
      mg.addColorStop(1, "rgba(165, 180, 252, 0)");
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(mx, my, mr * 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Dark base sphere
      ctx.fillStyle = "#1e293b";
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();

      // 3D-lit Moon side pointing toward Sun in camera space
      const lightDirX = sunCam.x;
      const lightDirY = -sunCam.y;
      const lightLen = Math.hypot(lightDirX, lightDirY) || 1;
      const lx = mx + (lightDirX / lightLen) * mr * 0.55;
      const ly = my + (lightDirY / lightLen) * mr * 0.55;
      const litGrad = ctx.createRadialGradient(lx, ly, mr * 0.15, mx, my, mr * 1.15);
      const litAlpha = Math.max(0.18, Math.min(1, moonFraction * 0.85 + 0.15));
      litGrad.addColorStop(0, `rgba(248, 250, 252, ${litAlpha.toFixed(2)})`);
      litGrad.addColorStop(0.6, `rgba(203, 213, 225, ${(litAlpha * 0.72).toFixed(2)})`);
      litGrad.addColorStop(1, "rgba(30, 41, 59, 0.1)");
      ctx.fillStyle = litGrad;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(199, 210, 254, 0.75)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.stroke();

      // Label
      ctx.save();
      ctx.font = "600 11.5px var(--font-sans, sans-serif)";
      ctx.textAlign = "center";
      ctx.fillStyle = "#c7d2fe";
      ctx.fillText(`☽ ${t("sun.earth.moonLabel")}`, mx, my + mr + 14);
      ctx.restore();
    }

    // ---- BACK LAYER (behind Earth) ----
    drawMoonOrbitHalf(false);
    if (sunScreen.z < 0) drawSunObject();
    if (moonScreen.z < 0) drawMoonObject();

    // ---- EARTH SPHERE ----
    // Outer atmospheric rim glow
    const atmoGrad = ctx.createRadialGradient(
      cx + sunCam.x * R * 0.25,
      cy - sunCam.y * R * 0.25,
      R * 0.85,
      cx,
      cy,
      R * 1.16,
    );
    atmoGrad.addColorStop(0, "rgba(56, 189, 248, 0.34)");
    atmoGrad.addColorStop(0.55, "rgba(37, 99, 235, 0.14)");
    atmoGrad.addColorStop(1, "rgba(37, 99, 235, 0)");
    ctx.fillStyle = atmoGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.16, 0, Math.PI * 2);
    ctx.fill();

    // Clip to Earth sphere disc
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    // Base ocean gradient (sunlit color; day/night shader will darken the night half)
    const oceanGrad = ctx.createRadialGradient(
      cx + sunCam.x * R * 0.45,
      cy - sunCam.y * R * 0.45,
      R * 0.1,
      cx,
      cy,
      R * 1.1,
    );
    oceanGrad.addColorStop(0, "#2574c9");
    oceanGrad.addColorStop(0.65, "#154b8f");
    oceanGrad.addColorStop(1, "#0c2d5c");
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    // Draw graticule lines (lat/lng grid)
    ctx.strokeStyle = "rgba(148, 197, 255, 0.18)";
    ctx.lineWidth = 0.8;
    for (let la = -60; la <= 60; la += 30) {
      ctx.beginPath();
      let started = false;
      for (let lo = -180; lo <= 180; lo += 6) {
        const p = toCameraSpace(latLngToVec3(la, lo), viewLng, viewLat);
        if (p.z >= 0) {
          const sx = cx + p.x * R;
          const sy = cy - p.y * R;
          if (!started) {
            ctx.moveTo(sx, sy);
            started = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        } else {
          started = false;
        }
      }
      ctx.strokeStyle = la === 0 ? "rgba(186, 230, 253, 0.34)" : "rgba(148, 197, 255, 0.16)";
      ctx.lineWidth = la === 0 ? 1.1 : 0.75;
      ctx.stroke();
    }
    for (let lo = -180; lo < 180; lo += 30) {
      ctx.beginPath();
      let started = false;
      for (let la = -84; la <= 84; la += 6) {
        const p = toCameraSpace(latLngToVec3(la, lo), viewLng, viewLat);
        if (p.z >= 0) {
          const sx = cx + p.x * R;
          const sy = cy - p.y * R;
          if (!started) {
            ctx.moveTo(sx, sy);
            started = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        } else {
          started = false;
        }
      }
      ctx.strokeStyle = lo === 0 ? "rgba(186, 230, 253, 0.28)" : "rgba(148, 197, 255, 0.15)";
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }

    // Draw world continents (projecting each polygon onto the front hemisphere, clamping horizon points cleanly)
    ctx.fillStyle = "#3a8d5c";
    ctx.strokeStyle = "rgba(167, 243, 208, 0.45)";
    ctx.lineWidth = 0.9;
    for (const poly of WORLD_LAND_POLYGONS) {
      let anyVisible = false;
      const projected: { x: number; y: number; z: number }[] = [];
      for (let i = 0; i < poly.length; i++) {
        const [lo1, la1] = poly[i];
        const [lo2, la2] = poly[(i + 1) % poly.length];
        // Subdivide long segments for smooth spherical curvature
        const steps = Math.max(1, Math.ceil(Math.hypot(lo2 - lo1, la2 - la1) / 8));
        for (let s = 0; s < steps; s++) {
          const f = s / steps;
          const lo = lo1 + (lo2 - lo1) * f;
          const la = la1 + (la2 - la1) * f;
          const p = toCameraSpace(latLngToVec3(la, lo), viewLng, viewLat);
          if (p.z > 0) anyVisible = true;
          // Project back-hemisphere vertices onto the silhouette limb so front fills stay intact
          if (p.z >= 0) {
            projected.push({ x: cx + p.x * R, y: cy - p.y * R, z: p.z });
          } else {
            const len2 = Math.hypot(p.x, p.y) || 1;
            projected.push({ x: cx + (p.x / len2) * R, y: cy - (p.y / len2) * R, z: p.z });
          }
        }
      }
      if (!anyVisible || projected.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(projected[0].x, projected[0].y);
      for (let i = 1; i < projected.length; i++) {
        ctx.lineTo(projected[i].x, projected[i].y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Per-pixel spherical Day/Night Terminator & Twilight Overlay
    if (!shadeCanvas) {
      shadeCanvas = document.createElement("canvas");
      shadeCanvas.width = SHADE_SIZE;
      shadeCanvas.height = SHADE_SIZE;
      shadeCtx = shadeCanvas.getContext("2d");
    }
    if (shadeCtx && shadeCanvas) {
      const img = shadeCtx.createImageData(SHADE_SIZE, SHADE_SIZE);
      const data = img.data;
      const half = SHADE_SIZE / 2;
      const invHalf = 1 / half;
      const sx = sunCam.x;
      const sy = sunCam.y;
      const sz = sunCam.z;

      for (let py = 0; py < SHADE_SIZE; py++) {
        const ny = (half - py - 0.5) * invHalf;
        const ny2 = ny * ny;
        for (let px = 0; px < SHADE_SIZE; px++) {
          const nx = (px + 0.5 - half) * invHalf;
          const r2 = nx * nx + ny2;
          if (r2 > 1.0) continue;
          const nz = Math.sqrt(1 - r2);
          const ndotl = nx * sx + ny * sy + nz * sz;
          const idx = (py * SHADE_SIZE + px) * 4;

          if (ndotl > 0.14) {
            // Day side: subtle warm sunlight highlight
            const spec = Math.pow(Math.max(0, ndotl), 5) * 28;
            data[idx] = 255;
            data[idx + 1] = 248;
            data[idx + 2] = 220;
            data[idx + 3] = Math.round(spec);
          } else if (ndotl >= -0.16) {
            // Twilight zone: smooth transition from daylight to night + warm amber terminator band
            const tNorm = (0.14 - ndotl) / 0.3; // 0 at day edge, 1 at night edge
            const smooth = tNorm * tNorm * (3 - 2 * tNorm);
            const twilightBell = Math.sin(tNorm * Math.PI); // peaks at terminator
            // Blend warm amber twilight into deep night navy
            data[idx] = Math.round(180 * twilightBell * (1 - smooth * 0.7) + 4 * smooth);
            data[idx + 1] = Math.round(72 * twilightBell * (1 - smooth * 0.7) + 10 * smooth);
            data[idx + 2] = Math.round(28 * twilightBell + 28 * smooth);
            data[idx + 3] = Math.round(smooth * 204 + twilightBell * 42);
          } else {
            // Night side: deep navy shadow
            data[idx] = 4;
            data[idx + 1] = 10;
            data[idx + 2] = 28;
            data[idx + 3] = 206;
          }
        }
      }
      shadeCtx.putImageData(img, 0, 0);
      ctx.drawImage(shadeCanvas, cx - R, cy - R, R * 2, R * 2);
    }

    // Crisp Solar Terminator curve on front hemisphere
    const termU = normalize(
      Math.abs(sunWorld.y) < 0.9 ? cross(sunWorld, { x: 0, y: 1, z: 0 }) : cross(sunWorld, { x: 1, y: 0, z: 0 }),
    );
    const termV = normalize(cross(sunWorld, termU));
    ctx.save();
    ctx.strokeStyle = "rgba(251, 146, 60, 0.72)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    let termDrawing = false;
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const p = toCameraSpace(
        {
          x: termU.x * ca + termV.x * sa,
          y: termU.y * ca + termV.y * sa,
          z: termU.z * ca + termV.z * sa,
        },
        viewLng,
        viewLat,
      );
      if (p.z >= 0) {
        const px = cx + p.x * R;
        const py = cy - p.y * R;
        if (!termDrawing) {
          ctx.moveTo(px, py);
          termDrawing = true;
        } else {
          ctx.lineTo(px, py);
        }
      } else {
        termDrawing = false;
      }
    }
    ctx.stroke();
    ctx.restore();

    // Subsolar point golden marker on Earth surface (if facing camera)
    if (sunCam.z > 0.02) {
      const spx = cx + sunCam.x * R;
      const spy = cy - sunCam.y * R;
      ctx.save();
      ctx.strokeStyle = "rgba(253, 224, 71, 0.85)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(spx, spy, 6.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(spx, spy, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Subtle 3D specular sphere rim
    ctx.strokeStyle = "rgba(125, 211, 252, 0.35)";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(cx, cy, R - 0.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore(); // end Earth clip

    // ---- HIGHLIGHTED OBSERVER LOCATION PIN ----
    const locX = cx + locCam.x * R;
    const locY = cy - locCam.y * R;
    if (locCam.z >= 0) {
      // Front hemisphere: bright glowing beacon + label pill
      ctx.save();
      const beaconGrad = ctx.createRadialGradient(locX, locY, 2, locX, locY, 16);
      beaconGrad.addColorStop(0, "rgba(244, 63, 94, 0.7)");
      beaconGrad.addColorStop(0.55, "rgba(251, 113, 133, 0.28)");
      beaconGrad.addColorStop(1, "rgba(244, 63, 94, 0)");
      ctx.fillStyle = beaconGrad;
      ctx.beginPath();
      ctx.arc(locX, locY, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.8;
      ctx.fillStyle = "#f43f5e";
      ctx.beginPath();
      ctx.arc(locX, locY, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Floating location pill
      const label = locationName.length > 20 ? locationName.slice(0, 19) + "…" : locationName;
      ctx.font = "600 11.5px var(--font-sans, sans-serif)";
      const textW = ctx.measureText(label).width;
      const pillW = textW + 16;
      const pillH = 22;
      const px = Math.max(8, Math.min(w - pillW - 8, locX - pillW / 2));
      const py = Math.max(8, locY - pillH - 10);

      ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
      ctx.strokeStyle = "rgba(244, 63, 94, 0.75)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, px + pillW / 2, py + pillH / 2 + 0.5);
      ctx.restore();
    } else {
      // Back hemisphere: subtle dashed ghost ring so user knows it's on the far side
      ctx.save();
      ctx.strokeStyle = "rgba(251, 113, 133, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(locX, locY, 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // ---- FRONT LAYER (in front of Earth) ----
    drawMoonOrbitHalf(true);
    if (sunScreen.z >= 0) drawSunObject();
    if (moonScreen.z >= 0) drawMoonObject();

    ctx.restore();
  }

  // Re-render whenever reactive props or camera change
  $effect(() => {
    void lat;
    void lng;
    void locationName;
    void subsolar.lat;
    void subsolar.lng;
    void sublunar.lat;
    void sublunar.lng;
    void moonFraction;
    void viewLng;
    void viewLat;
    void zoom;
    void canvasW;
    void canvasH;
    drawScene();
  });

  onMount(() => {
    if (!containerEl) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const rect = entry.contentRect;
        if (rect.width > 0) {
          canvasW = Math.round(rect.width);
          canvasH = Math.max(340, Math.min(440, Math.round(rect.width * 0.54)));
        }
      }
    });
    ro.observe(containerEl);
    return () => ro.disconnect();
  });
</script>

<div class="earth-card">
  <!-- Legend & Camera Presets Bar -->
  <div class="earth-legend-bar">
    <div class="earth-legend">
      <span class="legend-item">
        <span class="legend-dot" style="background: #fbbf24;"></span>
        {t("sun.earth.sunLabel")}
      </span>
      <span class="legend-item">
        <span class="legend-dot" style="background: #a5b4fc;"></span>
        {t("sun.earth.moonLabel")}
      </span>
      <span class="legend-item">
        <span class="legend-dot" style="background: #fb923c;"></span>
        {t("sun.earth.terminator")}
      </span>
      <span class="legend-item">
        <span class="legend-dot" style="background: #f43f5e;"></span>
        {t("sun.earth.selectedLoc")}
      </span>
    </div>

    <div class="earth-cam-actions">
      <button type="button" class="btn btn-ghost btn-sm" onclick={focusLocation}>
        {t("sun.earth.camLocation")}
      </button>
      <button type="button" class="btn btn-ghost btn-sm" onclick={focusSunlit}>
        {t("sun.earth.camSun")}
      </button>
      <button type="button" class="btn btn-ghost btn-sm" onclick={focusOverview}>
        {t("sun.earth.camOverview")}
      </button>
    </div>
  </div>

  <!-- Interactive 3D Space Canvas -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={containerEl}
    class="earth-stage"
    class:dragging={isDragging}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    onwheel={handleWheel}
  >
    <canvas
      bind:this={canvasEl}
      class="earth-canvas"
      style="width: {canvasW}px; height: {canvasH}px;"
      aria-label={t("sun.earth.ariaLabel")}
    ></canvas>

    <!-- Play/Pause button (matches Sky Dome top-right) -->
    <button
      type="button"
      class="play-fab"
      class:playing={isPlaying}
      onclick={onTogglePlay}
      title={isPlaying ? t("sun.chart.pause") : t("sun.chart.play")}
      aria-label={isPlaying ? t("sun.chart.pause") : t("sun.chart.play")}
    >
      {#if isPlaying}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <rect x="6" y="4" width="4.5" height="16" rx="1" />
          <rect x="13.5" y="4" width="4.5" height="16" rx="1" />
        </svg>
      {:else}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <polygon points="7 4 20 12 7 20 7 4" />
        </svg>
      {/if}
    </button>

    <!-- Zoom controls -->
    <div class="zoom-controls">
      <button type="button" class="zoom-btn" onclick={() => adjustZoom(0.18)} aria-label="Zoom in">+</button>
      <button type="button" class="zoom-btn" onclick={() => adjustZoom(-0.18)} aria-label="Zoom out">−</button>
    </div>

    <!-- Bottom HUD overlay -->
    <div class="earth-hud-left mono">
      <span>☀ {t("sun.earth.subsolar")}: {formatLat(subsolar.lat)}, {formatLng(subsolar.lng)}</span>
      <span>·</span>
      <span>∠ {t("sun.earth.elongation")}: {elongationDeg.toFixed(1)}°</span>
    </div>
    <div class="earth-hud-right">{t("sun.earth.dragHint")}</div>
  </div>
</div>

<style>
  .earth-card {
    display: flex;
    flex-direction: column;
  }

  .earth-legend-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border);
  }

  .earth-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .legend-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .earth-cam-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .earth-stage {
    position: relative;
    width: 100%;
    overflow: hidden;
    cursor: grab;
    user-select: none;
    touch-action: none;
    background: #060b18;
  }

  .earth-stage.dragging {
    cursor: grabbing;
  }

  .earth-canvas {
    display: block;
    margin: 0 auto;
  }

  .play-fab {
    position: absolute;
    top: 14px;
    right: 16px;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: 1px solid rgba(148, 163, 184, 0.3);
    background: rgba(15, 23, 42, 0.72);
    color: #f8fafc;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    backdrop-filter: blur(6px);
    transition:
      background 0.15s,
      border-color 0.15s;
  }

  .play-fab:hover {
    background: rgba(30, 41, 59, 0.9);
  }

  .play-fab.playing {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .zoom-controls {
    position: absolute;
    top: 62px;
    right: 19px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .zoom-btn {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    border: 1px solid rgba(148, 163, 184, 0.28);
    background: rgba(15, 23, 42, 0.72);
    color: #e2e8f0;
    font-size: 16px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    backdrop-filter: blur(6px);
  }

  .zoom-btn:hover {
    background: rgba(30, 41, 59, 0.92);
  }

  .earth-hud-left {
    position: absolute;
    bottom: 10px;
    left: 14px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: rgba(226, 232, 240, 0.8);
    background: rgba(15, 23, 42, 0.65);
    padding: 3px 8px;
    border-radius: 6px;
    pointer-events: none;
  }

  .earth-hud-right {
    position: absolute;
    bottom: 10px;
    right: 14px;
    font-size: 11px;
    color: rgba(203, 213, 225, 0.72);
    pointer-events: none;
  }

  @media (max-width: 640px) {
    .earth-hud-right {
      display: none;
    }
  }
</style>

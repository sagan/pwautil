<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import * as THREE from "three";
  import { i18n } from "../../lib/i18n/i18n.svelte";
  import {
    bvToRgb,
    DEG2RAD,
    equatorialToHorizontal,
    equatorialToUnitVec,
    getEquatorialToHorizontalMatrix3,
    horizontalToThreeVec,
    norm360,
    RAD2DEG,
    type CelestialBody,
  } from "./astronomy-engine";
  import { type CatalogStar } from "./bsc5-data";
  import { CONSTELLATIONS } from "./constellations-data";

  export type ViewMode = "dome" | "globe";

  export type SelectedTarget =
    | { kind: "star"; star: CatalogStar }
    | { kind: "body"; body: CelestialBody }
    | null;

  interface Props {
    stars: CatalogStar[];
    bodies: CelestialBody[];
    lat: number;
    lstDeg: number;
    sunAltitude: number;
    magLimit: number;
    viewMode: ViewMode;
    showConstellations: boolean;
    showConstellationLabels: boolean;
    showStarLabels: boolean;
    showAltAzGrid: boolean;
    showEqGrid: boolean;
    showEcliptic: boolean;
    showMilkyWay: boolean;
    showGround: boolean;
    showPlanets: boolean;
    selected: SelectedTarget;
    onSelect: (target: SelectedTarget) => void;
    onCameraChange?: (info: { azimuth: number; altitude: number; fov: number }) => void;
    onManualDrag?: () => void;
  }

  let {
    stars,
    bodies,
    lat,
    lstDeg,
    sunAltitude,
    magLimit,
    viewMode,
    showConstellations,
    showConstellationLabels,
    showStarLabels,
    showAltAzGrid,
    showEqGrid,
    showEcliptic,
    showMilkyWay,
    showGround,
    showPlanets,
    selected,
    onSelect,
    onCameraChange,
    onManualDrag,
  }: Props = $props();

  let containerEl: HTMLDivElement | undefined = $state();
  let webglCanvas: HTMLCanvasElement | undefined = $state();
  let overlayCanvas: HTMLCanvasElement | undefined = $state();

  const SPHERE_RADIUS = 100;

  // Camera orientation state
  // Dome mode: looking toward (viewAz, viewAlt) from center
  let viewAz = 180; // Start facing South (classic northern-hemisphere stargazing direction)
  let viewAlt = 22;
  let viewFov = 68;

  // Globe mode: exterior orbit camera
  let globeAz = 215;
  let globeEl = 28;
  let globeDist = 235;

  // Smooth slew animation target
  let slewTarget: { az: number; alt: number; fov?: number } | null = null;
  // Live gyroscope/compass target (dome mode)
  let sensorTarget: { az: number; alt: number } | null = null;

  // Hover state
  let hoveredTarget = $state<SelectedTarget>(null);
  let hoverScreenX = 0;
  let hoverScreenY = 0;

  // Three.js objects
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let celestialGroup: THREE.Group | null = null;
  let starMaterial: THREE.ShaderMaterial | null = null;
  let skyDomeMaterial: THREE.ShaderMaterial | null = null;
  let constellationLinesObj: THREE.LineSegments | null = null;
  let altAzGridGroup: THREE.Group | null = null;
  let eqGridGroup: THREE.Group | null = null;
  let eclipticLineObj: THREE.LineLoop | null = null;
  let milkyWayMesh: THREE.Mesh | null = null;
  let groundGroup: THREE.Group | null = null;
  let meadowDomeMesh: THREE.Mesh | null = null;
  let globeDiscMesh: THREE.Mesh | null = null;
  let landscapeMaterial: THREE.ShaderMaterial | null = null;
  let horizonRingObj: THREE.LineLoop | null = null;
  let rafId: number | null = null;
  let resizeObserver: ResizeObserver | null = null;

  // Pointer interaction state
  let isDragging = $state(false);
  let activePointers = new Map<number, { x: number; y: number }>();
  let lastPinchDist = 0;
  let pointerDownX = 0;
  let pointerDownY = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let pointerMovedDist = 0;

  // Precomputed star unit vectors in J2000 equatorial frame for fast picking & label projection
  let starEqVecs: Float32Array = new Float32Array(0);

  // Public imperative method: smoothly slew camera to look at (ra, dec)
  export function focusEquatorial(raDeg: number, decDeg: number) {
    const horiz = equatorialToHorizontal(raDeg, decDeg, lat, lstDeg);
    focusHorizontal(horiz.altitude, horiz.azimuth);
  }

  export function focusHorizontal(altDeg: number, azDeg: number) {
    if (viewMode === "dome") {
      const clampedAlt = showGround ? Math.max(-5, Math.min(89, altDeg)) : Math.max(-89, Math.min(89, altDeg));
      slewTarget = { az: norm360(azDeg), alt: clampedAlt, fov: Math.min(viewFov, 52) };
    } else {
      slewTarget = {
        az: norm360(azDeg),
        alt: Math.max(-80, Math.min(80, altDeg)),
      };
    }
  }

  export function resetView() {
    if (viewMode === "dome") {
      slewTarget = { az: lat >= 0 ? 180 : 0, alt: 22, fov: 68 };
    } else {
      globeDist = 235;
      slewTarget = { az: 215, alt: 28 };
    }
  }

  export function zoomBy(delta: number) {
    if (viewMode === "dome") {
      viewFov = Math.max(15, Math.min(115, viewFov + delta));
    } else {
      globeDist = Math.max(125, Math.min(360, globeDist + delta * 3));
    }
    notifyCamera();
  }

  export function setSensorTarget(azDeg: number, altDeg: number) {
    slewTarget = null;
    const minAlt = showGround ? -28 : -89;
    sensorTarget = {
      az: norm360(azDeg),
      alt: Math.max(minAlt, Math.min(89.5, altDeg)),
    };
  }

  export function clearSensorTarget() {
    sensorTarget = null;
  }

  function notifyCamera() {
    if (!onCameraChange) return;
    if (viewMode === "dome") {
      onCameraChange({ azimuth: norm360(viewAz), altitude: viewAlt, fov: viewFov });
    } else {
      onCameraChange({ azimuth: norm360(globeAz), altitude: globeEl, fov: 48 });
    }
  }

  function buildStarField(catalog: CatalogStar[]): THREE.Points {
    const count = catalog.length;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const mags = new Float32Array(count);
    const seeds = new Float32Array(count);
    starEqVecs = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const s = catalog[i];
      const [ux, uy, uz] = equatorialToUnitVec(s.ra, s.dec);
      starEqVecs[i * 3] = ux;
      starEqVecs[i * 3 + 1] = uy;
      starEqVecs[i * 3 + 2] = uz;

      positions[i * 3] = ux * SPHERE_RADIUS;
      positions[i * 3 + 1] = uy * SPHERE_RADIUS;
      positions[i * 3 + 2] = uz * SPHERE_RADIUS;

      const [r, g, b] = bvToRgb(s.bv);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;

      mags[i] = s.mag;
      seeds[i] = (s.hr * 0.6180339887) % 1;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    geom.setAttribute("aMag", new THREE.BufferAttribute(mags, 1));
    geom.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));

    starMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMagLimit: { value: magLimit },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uFovScale: { value: 1.0 },
        uTime: { value: 0 },
        uClipHorizon: { value: 1.0 },
        uDimBelow: { value: 0.12 },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aMag;
        attribute float aSeed;

        uniform float uMagLimit;
        uniform float uPixelRatio;
        uniform float uFovScale;
        uniform float uTime;
        uniform float uClipHorizon;
        uniform float uDimBelow;

        varying vec3 vColor;
        varying float vAlpha;
        varying float vBright;

        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vec4 mvPosition = viewMatrix * worldPos;
          gl_Position = projectionMatrix * mvPosition;

          float magDiff = uMagLimit - aMag;
          if (magDiff < -0.35) {
            gl_PointSize = 0.0;
            vAlpha = 0.0;
            vColor = aColor;
            vBright = 0.0;
            return;
          }

          float horizonFade = 1.0;
          if (uClipHorizon > 0.5 && worldPos.y < -0.8) {
            horizonFade = uDimBelow;
          } else if (uClipHorizon > 0.5 && worldPos.y < 1.5) {
            float t = smoothstep(-0.8, 1.5, worldPos.y);
            horizonFade = mix(uDimBelow, 1.0, t);
          }

          // Subtle twinkling
          float twinkle = 0.92 + 0.08 * sin(uTime * (2.2 + aSeed * 3.5) + aSeed * 62.83);

          // Perceptual size curve: bright stars (-1.5 to 1) noticeably larger, faint stars crisp pinpoints
          float normBright = clamp((6.5 - aMag) / 8.0, 0.0, 1.15);
          float baseSize = 1.5 + pow(normBright, 2.15) * 14.5;
          float limitSmooth = smoothstep(-0.35, 0.45, magDiff);

          gl_PointSize = clamp(baseSize * uFovScale * uPixelRatio * (0.75 + 0.25 * limitSmooth), 1.4, 34.0 * uPixelRatio);

          vColor = aColor;
          vAlpha = clamp((0.28 + 0.72 * pow(normBright, 0.75)) * limitSmooth * horizonFade * twinkle, 0.0, 1.0);
          vBright = clamp((2.5 - aMag) / 4.0, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        varying float vBright;

        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float dist = length(uv) * 2.0;
          if (dist > 1.0) discard;

          // Bright white-hot core + soft colored halo
          float core = exp(-dist * dist * (7.5 - vBright * 2.5));
          float halo = exp(-dist * (3.2 - vBright * 0.9)) * (0.45 + 0.35 * vBright);
          float intensity = clamp(core + halo, 0.0, 1.0);

          vec3 col = mix(vColor, vec3(1.0), core * (0.65 + 0.25 * vBright));
          gl_FragColor = vec4(col, intensity * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geom, starMaterial);
    points.frustumCulled = false;
    return points;
  }

  function buildConstellationLines(): THREE.LineSegments {
    const verts: number[] = [];
    const r = SPHERE_RADIUS * 0.996;
    for (const c of CONSTELLATIONS) {
      for (const poly of c.lines) {
        for (let i = 0; i < poly.length - 1; i++) {
          const [ra1, dec1] = poly[i];
          const [ra2, dec2] = poly[i + 1];
          const [x1, y1, z1] = equatorialToUnitVec(ra1, dec1);
          const [x2, y2, z2] = equatorialToUnitVec(ra2, dec2);
          verts.push(x1 * r, y1 * r, z1 * r, x2 * r, y2 * r, z2 * r);
        }
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x5b8fd9,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    return new THREE.LineSegments(geom, mat);
  }

  function buildAltAzGrid(): THREE.Group {
    const group = new THREE.Group();
    const r = SPHERE_RADIUS * 0.994;
    const mat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });

    // Altitude circles every 15 deg from 15 to 75
    for (let alt = 15; alt <= 75; alt += 15) {
      const pts: THREE.Vector3[] = [];
      for (let az = 0; az <= 360; az += 4) {
        const [x, y, z] = horizontalToThreeVec(alt, az);
        pts.push(new THREE.Vector3(x * r, y * r, z * r));
      }
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      group.add(new THREE.Line(geom, mat));
    }

    // Azimuth meridians every 30 deg from horizon to zenith
    for (let az = 0; az < 360; az += 30) {
      const pts: THREE.Vector3[] = [];
      for (let alt = 0; alt <= 90; alt += 3) {
        const [x, y, z] = horizontalToThreeVec(alt, az);
        pts.push(new THREE.Vector3(x * r, y * r, z * r));
      }
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      group.add(new THREE.Line(geom, mat));
    }

    return group;
  }

  function buildEquatorialGrid(): THREE.Group {
    const group = new THREE.Group();
    const r = SPHERE_RADIUS * 0.992;
    const mat = new THREE.LineBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const eqMat = new THREE.LineBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });

    // Declination circles
    for (let dec = -60; dec <= 60; dec += 30) {
      const pts: THREE.Vector3[] = [];
      for (let ra = 0; ra <= 360; ra += 4) {
        const [x, y, z] = equatorialToUnitVec(ra, dec);
        pts.push(new THREE.Vector3(x * r, y * r, z * r));
      }
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      group.add(new THREE.Line(geom, dec === 0 ? eqMat : mat));
    }

    // Right Ascension meridians every 2 hours (30 deg)
    for (let ra = 0; ra < 360; ra += 30) {
      const pts: THREE.Vector3[] = [];
      for (let dec = -80; dec <= 80; dec += 4) {
        const [x, y, z] = equatorialToUnitVec(ra, dec);
        pts.push(new THREE.Vector3(x * r, y * r, z * r));
      }
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      group.add(new THREE.Line(geom, mat));
    }

    return group;
  }

  function buildEclipticLine(): THREE.LineLoop {
    const r = SPHERE_RADIUS * 0.993;
    const eps = 23.4393 * DEG2RAD;
    const pts: THREE.Vector3[] = [];
    for (let lon = 0; lon < 360; lon += 3) {
      const l = lon * DEG2RAD;
      const ex = Math.cos(l);
      const ey = Math.sin(l) * Math.cos(eps);
      const ez = Math.sin(l) * Math.sin(eps);
      pts.push(new THREE.Vector3(ex * r, ey * r, ez * r));
    }
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    return new THREE.LineLoop(geom, mat);
  }

  function buildMilkyWayBand(): THREE.Mesh {
    // Soft translucent spherical band oriented along the Galactic Equator
    // North Galactic Pole (J2000): RA = 192.8595 deg, Dec = +27.1283 deg
    const [nx, ny, nz] = equatorialToUnitVec(192.8595, 27.1283);
    const ngp = new THREE.Vector3(nx, ny, nz).normalize();

    const geom = new THREE.SphereGeometry(SPHERE_RADIUS * 1.02, 48, 32);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uNgp: { value: ngp },
      },
      vertexShader: `
        varying vec3 vLocalDir;
        void main() {
          vLocalDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uNgp;
        varying vec3 vLocalDir;
        void main() {
          float b = abs(dot(normalize(vLocalDir), uNgp));
          float band = exp(-b * b * 32.0);
          float core = exp(-b * b * 120.0);
          // Subtle galactic longitude modulation (brighter toward Sagittarius RA~266, Dec~-29)
          vec3 gc = normalize(vec3(-0.055, -0.873, -0.484));
          float towardCenter = 0.65 + 0.45 * max(0.0, dot(normalize(vLocalDir), gc));
          float alpha = (band * 0.085 + core * 0.055) * towardCenter;
          vec3 col = mix(vec3(0.42, 0.56, 0.85), vec3(0.75, 0.82, 0.98), core);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Mesh(geom, mat);
  }

  function buildSkyDome(): THREE.Mesh {
    const geom = new THREE.SphereGeometry(SPHERE_RADIUS * 1.06, 48, 32);
    skyDomeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTwilight: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTwilight;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          // Deep night palette
          vec3 nightZenith = vec3(0.012, 0.020, 0.052);
          vec3 nightHorizon = vec3(0.045, 0.075, 0.155);
          // Twilight / daylight palette
          vec3 dayZenith = vec3(0.06, 0.16, 0.36);
          vec3 dayHorizon = vec3(0.24, 0.34, 0.52);

          vec3 zenith = mix(nightZenith, dayZenith, uTwilight);
          vec3 horizon = mix(nightHorizon, dayHorizon, uTwilight);
          vec3 col = mix(horizon, zenith, pow(h, 0.55));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
    });
    return new THREE.Mesh(geom, skyDomeMaterial);
  }

  function buildGroundAndHorizon(): {
    group: THREE.Group;
    ring: THREE.LineLoop;
    meadowMesh: THREE.Mesh;
    discMesh: THREE.Mesh;
  } {
    const group = new THREE.Group();

    // 1. Stellarium-style 360° procedural open meadow, rolling hills & distant treeline dome
    // Covers from +14.4° above horizon down to nadir (-90°), rendered only in dome mode.
    const meadowGeom = new THREE.SphereGeometry(
      SPHERE_RADIUS * 0.986,
      96,
      48,
      0,
      Math.PI * 2,
      Math.PI * 0.42,
      Math.PI * 0.58,
    );
    landscapeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTwilight: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTwilight;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float amp = 0.5;
          for (int i = 0; i < 4; i++) {
            v += amp * vnoise(p);
            p = p * 2.04 + vec2(13.7, 29.3);
            amp *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float elev = asin(clamp(dir.y, -1.0, 1.0));
          float az = atan(dir.x, -dir.z); // [-PI, PI], wraps seamlessly on integer harmonics

          // Distant rolling hills profile (approx 0.2° to 2.2° above horizon)
          float hillH = 0.014
            + 0.011 * sin(az * 2.0 + 0.5)
            + 0.008 * sin(az * 3.0 - 1.3)
            + 0.005 * sin(az * 5.0 + 2.1)
            + 0.003 * sin(az * 8.0 - 0.7);
          hillH = max(0.003, hillH);

          // Scenic distant treeline / hedgerow clusters (leaves wide open meadow vistas)
          float clusterMask = smoothstep(
            0.12,
            0.58,
            0.48 * sin(az * 2.0 - 0.8) + 0.34 * sin(az * 3.0 + 1.9) + 0.22 * cos(az * 5.0 - 0.4)
          );
          float canopy = 0.55
            + 0.25 * sin(az * 29.0 + sin(az * 7.0) * 1.6)
            + 0.20 * sin(az * 61.0 + cos(az * 13.0) * 2.1);
          float treeH = hillH * 0.65 + clusterMask * (0.016 + 0.022 * clamp(canopy, 0.0, 1.0));

          float maxRidge = max(hillH, treeH);
          // Smooth anti-aliased sky edge above terrain
          float terrainAlpha = 1.0 - smoothstep(maxRidge - 0.0022, maxRidge + 0.0018, elev);
          if (terrainAlpha <= 0.004) discard;

          // Palette: rich starlit/moonlit meadow at night -> warm twilight -> lush sunlit green by day
          float duskGlow = sin(clamp(uTwilight, 0.0, 1.0) * 3.14159) * 0.25;

          vec3 nightGrassDark = vec3(0.055, 0.110, 0.072);
          vec3 nightGrassLight = vec3(0.115, 0.205, 0.128);
          vec3 dayGrassDark = vec3(0.16, 0.33, 0.12);
          vec3 dayGrassLight = vec3(0.34, 0.52, 0.21);

          vec3 grassDark = mix(nightGrassDark, dayGrassDark, uTwilight) + vec3(0.04, 0.025, 0.01) * duskGlow;
          vec3 grassLight = mix(nightGrassLight, dayGrassLight, uTwilight) + vec3(0.07, 0.04, 0.01) * duskGlow;

          vec3 nightMist = vec3(0.075, 0.130, 0.205);
          vec3 dayMist = vec3(0.36, 0.48, 0.62);
          vec3 mistCol = mix(nightMist, dayMist, uTwilight) + vec3(0.14, 0.08, 0.03) * duskGlow;

          vec3 nightHill = vec3(0.052, 0.095, 0.118);
          vec3 dayHill = vec3(0.18, 0.31, 0.24);
          vec3 hillCol = mix(nightHill, dayHill, uTwilight);

          vec3 nightTree = vec3(0.038, 0.076, 0.058);
          vec3 dayTree = vec3(0.10, 0.22, 0.11);
          vec3 treeCol = mix(nightTree, dayTree, uTwilight);

          vec3 col;

          if (elev >= 0.0) {
            // Above mathematical horizon: distant hills & treeline silhouettes
            float isTree = smoothstep(treeH + 0.0015, treeH - 0.002, elev) * step(hillH * 0.7, treeH);
            float treeFoliage = 0.78 + 0.22 * vnoise(vec2(az * 48.0, elev * 180.0));
            vec3 farHill = mix(mistCol, hillCol, 0.72);
            vec3 midTree = treeCol * treeFoliage;
            col = mix(farHill, midTree, isTree * clusterMask);
            // Soft atmospheric blend right at the horizon base
            float baseBlend = smoothstep(0.0, 0.015, elev);
            col = mix(mix(grassLight, mistCol, 0.58), col, baseBlend);
          } else {
            // Below horizon: perspective-projected open meadow grassland
            float negY = max(0.032, -dir.y);
            vec2 gp = dir.xz / negY;
            float dist = length(gp);

            // Multi-scale organic field & grass pattern
            float fieldPatch = fbm(gp * 0.16);
            float grassClump = vnoise(gp * 1.15 + vec2(fieldPatch * 1.5));
            float fineFade = exp(-dist * 0.14);
            float fineBlade = vnoise(gp * 6.5) * fineFade;

            float gMix = clamp(fieldPatch * 0.62 + grassClump * 0.28 + fineBlade * 0.18, 0.0, 1.0);
            vec3 meadow = mix(grassDark, grassLight, gMix);

            // Subtle dry-grass / wildflower meadow warmth in patches
            vec3 warmTint = mix(vec3(0.10, 0.14, 0.07), vec3(0.38, 0.42, 0.18), uTwilight);
            float warmMask = smoothstep(0.58, 0.85, fbm(gp * 0.24 + vec2(7.3, -4.1)));
            meadow = mix(meadow, warmTint, warmMask * 0.35);

            // Soft vignette right beneath observer's feet so it feels grounded
            float feetShade = 0.78 + 0.22 * smoothstep(-1.45, -0.35, elev);
            meadow *= feetShade;

            // Smooth atmospheric horizon haze as distance approaches horizon
            float fogFactor = 1.0 - exp(-dist * 0.068);
            col = mix(meadow, mix(grassLight, mistCol, 0.62), clamp(fogFactor * 0.78, 0.0, 0.78));
          }

          gl_FragColor = vec4(col, terrainAlpha);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    const meadowMesh = new THREE.Mesh(meadowGeom, landscapeMaterial);
    group.add(meadowMesh);

    // 2. Clean translucent meadow-tinted horizon disc for exterior 3D globe mode
    const discGeom = new THREE.CircleGeometry(SPHERE_RADIUS * 0.985, 64);
    discGeom.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0x163024,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const discMesh = new THREE.Mesh(discGeom, discMat);
    group.add(discMesh);

    // 3. Subtle horizon reference ring at Alt = 0°
    const ringPts: THREE.Vector3[] = [];
    const r = SPHERE_RADIUS * 0.99;
    for (let i = 0; i < 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.sin(a) * r, 0, -Math.cos(a) * r));
    }
    const ringGeom = new THREE.BufferGeometry().setFromPoints(ringPts);
    const ringMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.35,
    });
    const ring = new THREE.LineLoop(ringGeom, ringMat);
    group.add(ring);

    return { group, ring, meadowMesh, discMesh };
  }

  function updateCelestialMatrix() {
    if (!celestialGroup) return;
    const m = getEquatorialToHorizontalMatrix3(lat, lstDeg);
    const mat4 = new THREE.Matrix4().set(
      m[0], m[1], m[2], 0,
      m[3], m[4], m[5], 0,
      m[6], m[7], m[8], 0,
      0, 0, 0, 1,
    );
    celestialGroup.matrixAutoUpdate = false;
    celestialGroup.matrix.copy(mat4);
    celestialGroup.matrixWorldNeedsUpdate = true;
  }

  function updateCameraTransform() {
    if (!camera) return;
    if (viewMode === "dome") {
      camera.fov = viewFov;
      camera.position.set(0, 0, 0);
      const [tx, ty, tz] = horizontalToThreeVec(viewAlt, viewAz);
      camera.up.set(0, 1, 0);
      camera.lookAt(tx * 10, ty * 10, tz * 10);
      camera.updateProjectionMatrix();
    } else {
      camera.fov = 48;
      const [cx, cy, cz] = horizontalToThreeVec(globeEl, globeAz);
      camera.position.set(cx * globeDist, cy * globeDist, cz * globeDist);
      camera.up.set(0, 1, 0);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
    }
  }

  // Project a 3D world point to 2D canvas pixel coordinates (returns null if behind camera)
  const tmpProj = new THREE.Vector3();
  function projectToScreen(wx: number, wy: number, wz: number, width: number, height: number): { x: number; y: number; visible: boolean } {
    if (!camera) return { x: 0, y: 0, visible: false };
    tmpProj.set(wx, wy, wz);
    // Check in front of camera in camera space
    const camSpace = tmpProj.clone().applyMatrix4(camera.matrixWorldInverse);
    if (camSpace.z >= -0.1) return { x: 0, y: 0, visible: false };
    tmpProj.project(camera);
    const x = (tmpProj.x * 0.5 + 0.5) * width;
    const y = (-tmpProj.y * 0.5 + 0.5) * height;
    const inBounds = x >= -80 && x <= width + 80 && y >= -40 && y <= height + 40;
    return { x, y, visible: inBounds };
  }

  function renderOverlay(timeSec: number) {
    if (!overlayCanvas || !camera || !containerEl) return;
    const ctx = overlayCanvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = containerEl.clientWidth;
    const height = containerEl.clientHeight;
    if (overlayCanvas.width !== Math.floor(width * dpr) || overlayCanvas.height !== Math.floor(height * dpr)) {
      overlayCanvas.width = Math.floor(width * dpr);
      overlayCanvas.height = Math.floor(height * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const isZh = i18n.locale === "zh-CN";
    const m = getEquatorialToHorizontalMatrix3(lat, lstDeg);
    const placedBoxes: { x1: number; y1: number; x2: number; y2: number }[] = [];

    const overlaps = (x1: number, y1: number, x2: number, y2: number) => {
      for (let i = 0; i < placedBoxes.length; i++) {
        const b = placedBoxes[i];
        if (x1 < b.x2 && x2 > b.x1 && y1 < b.y2 && y2 > b.y1) return true;
      }
      return false;
    };

    // 1. Cardinal & intercardinal compass labels on horizon
    const compassDirs = [
      { az: 0, en: "N", zh: "北", major: true },
      { az: 45, en: "NE", zh: "东北", major: false },
      { az: 90, en: "E", zh: "东", major: true },
      { az: 135, en: "SE", zh: "东南", major: false },
      { az: 180, en: "S", zh: "南", major: true },
      { az: 225, en: "SW", zh: "西南", major: false },
      { az: 270, en: "W", zh: "西", major: true },
      { az: 315, en: "NW", zh: "西北", major: false },
    ];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const d of compassDirs) {
      const [hx, hy, hz] = horizontalToThreeVec(0.5, d.az);
      const p = projectToScreen(hx * SPHERE_RADIUS * 0.99, hy * SPHERE_RADIUS * 0.99, hz * SPHERE_RADIUS * 0.99, width, height);
      if (!p.visible) continue;
      const label = isZh ? `${d.zh} ${d.en}` : d.en;
      ctx.font = d.major ? "700 12px system-ui, sans-serif" : "500 10px system-ui, sans-serif";
      const tw = ctx.measureText(label).width;
      // Pill backdrop
      ctx.fillStyle = d.major ? "rgba(15, 23, 42, 0.78)" : "rgba(15, 23, 42, 0.55)";
      ctx.beginPath();
      ctx.roundRect(p.x - tw / 2 - 6, p.y - 10, tw + 12, 20, 10);
      ctx.fill();
      ctx.strokeStyle = d.az === 0 ? "rgba(248, 113, 113, 0.75)" : "rgba(56, 189, 248, 0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = d.az === 0 ? "#fca5a5" : d.major ? "#7dd3fc" : "#94a3b8";
      ctx.fillText(label, p.x, p.y);
      placedBoxes.push({ x1: p.x - tw / 2 - 8, y1: p.y - 12, x2: p.x + tw / 2 + 8, y2: p.y + 12 });
    }

    // 2. Constellation labels
    if (showConstellationLabels) {
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const c of CONSTELLATIONS) {
        const [ex, ey, ez] = equatorialToUnitVec(c.ra, c.dec);
        const wx = (m[0] * ex + m[1] * ey + m[2] * ez) * SPHERE_RADIUS;
        const wy = (m[3] * ex + m[4] * ey + m[5] * ez) * SPHERE_RADIUS;
        const wz = (m[6] * ex + m[7] * ey + m[8] * ez) * SPHERE_RADIUS;
        if (showGround && viewMode === "dome" && wy < 1.5) continue;
        const p = projectToScreen(wx, wy, wz, width, height);
        if (!p.visible) continue;
        const label = isZh ? c.zh : c.en;
        const tw = ctx.measureText(label).width;
        if (overlaps(p.x - tw / 2 - 4, p.y - 7, p.x + tw / 2 + 4, p.y + 7)) continue;
        ctx.fillStyle = wy < 0 ? "rgba(125, 211, 252, 0.25)" : "rgba(147, 197, 253, 0.68)";
        ctx.fillText(label, p.x, p.y);
        placedBoxes.push({ x1: p.x - tw / 2 - 4, y1: p.y - 7, x2: p.x + tw / 2 + 4, y2: p.y + 7 });
      }
    }

    // 3. Solar System bodies (Sun, Moon, Planets)
    if (showPlanets) {
      for (const body of bodies) {
        if (showGround && viewMode === "dome" && body.altitude < -1) continue;
        const [hx, hy, hz] = horizontalToThreeVec(body.altitude, body.azimuth);
        const p = projectToScreen(hx * SPHERE_RADIUS * 0.995, hy * SPHERE_RADIUS * 0.995, hz * SPHERE_RADIUS * 0.995, width, height);
        if (!p.visible) continue;

        const isBelow = body.altitude < 0;
        const alpha = isBelow ? 0.3 : 1.0;

        ctx.save();
        ctx.globalAlpha = alpha;

        if (body.kind === "sun") {
          const grad = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 18);
          grad.addColorStop(0, "rgba(254, 240, 138, 1)");
          grad.addColorStop(0.4, "rgba(250, 204, 21, 0.65)");
          grad.addColorStop(1, "rgba(250, 204, 21, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
          ctx.fill();
        } else if (body.kind === "moon") {
          const grad = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 14);
          grad.addColorStop(0, "rgba(241, 245, 249, 0.95)");
          grad.addColorStop(0.55, "rgba(203, 213, 225, 0.5)");
          grad.addColorStop(1, "rgba(203, 213, 225, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#f8fafc";
          ctx.beginPath();
          ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Planet dot + ring
          ctx.fillStyle = body.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = body.color;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        const label = `${body.symbol} ${isZh ? body.nameZh : body.name}`;
        ctx.font = "600 11px system-ui, sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillStyle = body.color;
        ctx.fillText(label, p.x + 11, p.y);
        const tw = ctx.measureText(label).width;
        placedBoxes.push({ x1: p.x - 8, y1: p.y - 8, x2: p.x + 12 + tw, y2: p.y + 8 });
        ctx.restore();
      }
    }

    // 4. Named Bright Star Labels (adaptive to FOV: zoomed in shows fainter named stars)
    if (showStarLabels) {
      const labelMagCutoff = Math.min(magLimit, viewMode === "dome" ? (viewFov < 30 ? 4.2 : viewFov < 50 ? 3.2 : 2.35) : 2.1);
      ctx.font = "500 11px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";

      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        if (s.mag > labelMagCutoff) break; // catalog is sorted by mag ascending!
        if (!s.name && !s.nameZh) continue;

        const ex = starEqVecs[i * 3];
        const ey = starEqVecs[i * 3 + 1];
        const ez = starEqVecs[i * 3 + 2];
        const wx = (m[0] * ex + m[1] * ey + m[2] * ez) * SPHERE_RADIUS;
        const wy = (m[3] * ex + m[4] * ey + m[5] * ez) * SPHERE_RADIUS;
        const wz = (m[6] * ex + m[7] * ey + m[8] * ez) * SPHERE_RADIUS;

        if (showGround && viewMode === "dome" && wy < 0.5) continue;
        const p = projectToScreen(wx, wy, wz, width, height);
        if (!p.visible) continue;

        const label = isZh && s.nameZh ? s.nameZh : s.name;
        const tw = ctx.measureText(label).width;
        const bx1 = p.x + 6;
        const by1 = p.y - 7;
        const bx2 = bx1 + tw + 4;
        const by2 = p.y + 7;
        if (overlaps(bx1, by1, bx2, by2)) continue;

        ctx.fillStyle = wy < 0 ? "rgba(226, 232, 240, 0.25)" : "rgba(241, 245, 249, 0.88)";
        ctx.fillText(label, p.x + 8, p.y);
        placedBoxes.push({ x1: bx1, y1: by1, x2: bx2, y2: by2 });
      }
    }

    // 5. Selected target animated reticle
    if (selected) {
      let wx = 0;
      let wy = 0;
      let wz = 0;
      let title = "";
      if (selected.kind === "star") {
        const idx = selected.star.idx;
        const ex = starEqVecs[idx * 3];
        const ey = starEqVecs[idx * 3 + 1];
        const ez = starEqVecs[idx * 3 + 2];
        wx = (m[0] * ex + m[1] * ey + m[2] * ez) * SPHERE_RADIUS;
        wy = (m[3] * ex + m[4] * ey + m[5] * ez) * SPHERE_RADIUS;
        wz = (m[6] * ex + m[7] * ey + m[8] * ez) * SPHERE_RADIUS;
        const s = selected.star;
        title = isZh && s.nameZh ? `${s.nameZh} (${s.name || s.desig || `HR ${s.hr}`})` : s.name || s.desig || `HR ${s.hr}`;
      } else {
        const [hx, hy, hz] = horizontalToThreeVec(selected.body.altitude, selected.body.azimuth);
        wx = hx * SPHERE_RADIUS;
        wy = hy * SPHERE_RADIUS;
        wz = hz * SPHERE_RADIUS;
        title = isZh ? `${selected.body.nameZh} (${selected.body.name})` : selected.body.name;
      }

      const p = projectToScreen(wx, wy, wz, width, height);
      if (p.visible) {
        const pulse = 13 + Math.sin(timeSec * 4) * 2.5;
        ctx.save();
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, pulse, 0, Math.PI * 2);
        ctx.stroke();

        // Crosshair ticks
        const tickIn = pulse + 3;
        const tickOut = pulse + 9;
        ctx.beginPath();
        ctx.moveTo(p.x - tickOut, p.y);
        ctx.lineTo(p.x - tickIn, p.y);
        ctx.moveTo(p.x + tickIn, p.y);
        ctx.lineTo(p.x + tickOut, p.y);
        ctx.moveTo(p.x, p.y - tickOut);
        ctx.lineTo(p.x, p.y - tickIn);
        ctx.moveTo(p.x, p.y + tickIn);
        ctx.lineTo(p.x, p.y + tickOut);
        ctx.stroke();

        // Highlight pill
        ctx.font = "600 12px system-ui, sans-serif";
        const tw = ctx.measureText(title).width;
        const lx = Math.min(width - tw - 16, Math.max(12, p.x + pulse + 12));
        const ly = Math.min(height - 20, Math.max(20, p.y));
        ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
        ctx.beginPath();
        ctx.roundRect(lx - 6, ly - 12, tw + 12, 24, 6);
        ctx.fill();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.7)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#e0f2fe";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(title, lx, ly);
        ctx.restore();
      }
    }

    // 6. Hover tooltip (only when not dragging and different from selected)
    if (hoveredTarget && !isDragging) {
      let label = "";
      if (hoveredTarget.kind === "star") {
        const s = hoveredTarget.star;
        const n = isZh && s.nameZh ? `${s.nameZh} · ${s.name}` : s.name || s.desig || `HR ${s.hr}`;
        label = `${n}  (mag ${s.mag.toFixed(2)})`;
      } else {
        const b = hoveredTarget.body;
        label = `${b.symbol} ${isZh ? b.nameZh : b.name}`;
      }
      ctx.save();
      ctx.font = "500 11px system-ui, sans-serif";
      const tw = ctx.measureText(label).width;
      const tx = Math.min(width - tw - 18, Math.max(10, hoverScreenX + 14));
      const ty = Math.max(20, hoverScreenY - 16);
      ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
      ctx.beginPath();
      ctx.roundRect(tx - 6, ty - 11, tw + 12, 22, 6);
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#f1f5f9";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, tx, ty);
      ctx.restore();
    }
  }

  // Pick closest visible star or solar system body to screen coordinates (sx, sy)
  function pickAtScreen(sx: number, sy: number): SelectedTarget {
    if (!camera || !containerEl) return null;
    const width = containerEl.clientWidth;
    const height = containerEl.clientHeight;
    const hitRadiusPx = 18;
    const m = getEquatorialToHorizontalMatrix3(lat, lstDeg);

    let bestTarget: SelectedTarget = null;
    let bestScore = Infinity;

    // 1. Check solar system bodies first
    if (showPlanets) {
      for (const body of bodies) {
        if (showGround && viewMode === "dome" && body.altitude < -1) continue;
        const [hx, hy, hz] = horizontalToThreeVec(body.altitude, body.azimuth);
        const p = projectToScreen(hx * SPHERE_RADIUS, hy * SPHERE_RADIUS, hz * SPHERE_RADIUS, width, height);
        if (!p.visible) continue;
        const d = Math.hypot(p.x - sx, p.y - sy);
        if (d <= hitRadiusPx + 4 && d - 3 < bestScore) {
          bestScore = d - 3;
          bestTarget = { kind: "body", body };
        }
      }
    }

    // 2. Check BSC5 stars up to magLimit
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      if (s.mag > magLimit + 0.15) break; // sorted ascending!

      const ex = starEqVecs[i * 3];
      const ey = starEqVecs[i * 3 + 1];
      const ez = starEqVecs[i * 3 + 2];
      const wx = (m[0] * ex + m[1] * ey + m[2] * ez) * SPHERE_RADIUS;
      const wy = (m[3] * ex + m[4] * ey + m[5] * ez) * SPHERE_RADIUS;
      const wz = (m[6] * ex + m[7] * ey + m[8] * ez) * SPHERE_RADIUS;

      if (showGround && viewMode === "dome" && wy < -0.5) continue;

      const p = projectToScreen(wx, wy, wz, width, height);
      if (!p.visible) continue;

      const d = Math.hypot(p.x - sx, p.y - sy);
      if (d <= hitRadiusPx) {
        // Slight preference for brighter stars when overlapping
        const score = d + Math.max(0, s.mag + 1.5) * 0.7;
        if (score < bestScore) {
          bestScore = score;
          bestTarget = { kind: "star", star: s };
        }
      }
    }

    return bestTarget;
  }

  function handlePointerDown(e: PointerEvent) {
    if (!overlayCanvas) return;
    overlayCanvas.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    slewTarget = null;

    if (activePointers.size === 1) {
      isDragging = true;
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      pointerMovedDist = 0;
    } else if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  }

  function handlePointerMove(e: PointerEvent) {
    if (!overlayCanvas) return;
    const rect = overlayCanvas.getBoundingClientRect();
    hoverScreenX = e.clientX - rect.left;
    hoverScreenY = e.clientY - rect.top;

    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist > 0) {
        const delta = lastPinchDist - dist;
        zoomBy(delta * 0.16);
      }
      lastPinchDist = dist;
      pointerMovedDist += 10;
      return;
    }

    if (isDragging) {
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      pointerMovedDist += Math.hypot(dx, dy);
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;

      if (sensorTarget && pointerMovedDist > 12) {
        sensorTarget = null;
        onManualDrag?.();
      }

      if (viewMode === "dome") {
        // Natural drag-the-sky feel: dragging right moves sky right (decreases azimuth)
        const sensitivity = (viewFov / 68) * 0.22;
        viewAz = norm360(viewAz - dx * sensitivity);
        const minAlt = showGround ? -28 : -89;
        viewAlt = Math.max(minAlt, Math.min(89.5, viewAlt + dy * sensitivity));
      } else {
        globeAz = norm360(globeAz - dx * 0.35);
        globeEl = Math.max(-85, Math.min(85, globeEl + dy * 0.35));
      }
      notifyCamera();
    } else if (e.pointerType === "mouse") {
      hoveredTarget = pickAtScreen(hoverScreenX, hoverScreenY);
    }
  }

  function handlePointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = 0;

    if (isDragging && activePointers.size === 0) {
      isDragging = false;
      if (pointerMovedDist < 6 && overlayCanvas) {
        const rect = overlayCanvas.getBoundingClientRect();
        const picked = pickAtScreen(e.clientX - rect.left, e.clientY - rect.top);
        onSelect(picked);
      }
    }
  }

  function handlePointerLeave() {
    hoveredTarget = null;
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    slewTarget = null;
    const step = Math.sign(e.deltaY) * Math.min(8, Math.max(2, Math.abs(e.deltaY) * 0.05));
    zoomBy(step);
  }

  function handleResize() {
    if (!renderer || !camera || !containerEl) return;
    const w = Math.max(1, containerEl.clientWidth);
    const h = Math.max(1, containerEl.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // Reactive updates for layer visibility and uniforms
  $effect(() => {
    if (constellationLinesObj) constellationLinesObj.visible = showConstellations;
  });
  $effect(() => {
    if (altAzGridGroup) altAzGridGroup.visible = showAltAzGrid;
  });
  $effect(() => {
    if (eqGridGroup) eqGridGroup.visible = showEqGrid;
  });
  $effect(() => {
    if (eclipticLineObj) eclipticLineObj.visible = showEcliptic;
  });
  $effect(() => {
    if (milkyWayMesh) milkyWayMesh.visible = showMilkyWay;
  });
  $effect(() => {
    if (groundGroup) {
      groundGroup.visible = showGround;
    }
    if (meadowDomeMesh) {
      meadowDomeMesh.visible = showGround && viewMode === "dome";
    }
    if (globeDiscMesh) {
      globeDiscMesh.visible = showGround && viewMode === "globe";
    }
  });
  $effect(() => {
    void lat;
    void lstDeg;
    updateCelestialMatrix();
  });
  $effect(() => {
    if (starMaterial) {
      starMaterial.uniforms.uMagLimit.value = magLimit;
      starMaterial.uniforms.uClipHorizon.value = showGround ? 1.0 : 0.0;
      starMaterial.uniforms.uDimBelow.value = viewMode === "globe" ? 0.2 : 0.0;
    }
  });
  $effect(() => {
    // Smooth twilight transition as Sun moves from -18 deg (full night) to +10 deg (daylight)
    const twilight = Math.max(0, Math.min(1, (sunAltitude + 18) / 28));
    if (skyDomeMaterial) {
      skyDomeMaterial.uniforms.uTwilight.value = twilight;
    }
    if (landscapeMaterial) {
      landscapeMaterial.uniforms.uTwilight.value = twilight;
    }
  });

  onMount(() => {
    if (!webglCanvas || !containerEl) return;

    renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x030712, 1);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(
      viewFov,
      Math.max(1, containerEl.clientWidth) / Math.max(1, containerEl.clientHeight),
      0.1,
      1000,
    );

    // Sky dome (horizontal frame)
    scene.add(buildSkyDome());

    // Celestial sphere group (J2000 equatorial frame rotated by lat & LST)
    celestialGroup = new THREE.Group();
    milkyWayMesh = buildMilkyWayBand();
    milkyWayMesh.visible = showMilkyWay;
    celestialGroup.add(milkyWayMesh);

    eqGridGroup = buildEquatorialGrid();
    eqGridGroup.visible = showEqGrid;
    celestialGroup.add(eqGridGroup);

    eclipticLineObj = buildEclipticLine();
    eclipticLineObj.visible = showEcliptic;
    celestialGroup.add(eclipticLineObj);

    constellationLinesObj = buildConstellationLines();
    constellationLinesObj.visible = showConstellations;
    celestialGroup.add(constellationLinesObj);

    celestialGroup.add(buildStarField(stars));
    scene.add(celestialGroup);

    // Horizontal frame helpers
    altAzGridGroup = buildAltAzGrid();
    altAzGridGroup.visible = showAltAzGrid;
    scene.add(altAzGridGroup);

    const groundRes = buildGroundAndHorizon();
    groundGroup = groundRes.group;
    horizonRingObj = groundRes.ring;
    meadowDomeMesh = groundRes.meadowMesh;
    globeDiscMesh = groundRes.discMesh;
    groundGroup.visible = showGround;
    meadowDomeMesh.visible = showGround && viewMode === "dome";
    globeDiscMesh.visible = showGround && viewMode === "globe";
    scene.add(groundGroup);

    updateCelestialMatrix();
    handleResize();
    notifyCamera();

    resizeObserver = new ResizeObserver(() => handleResize());
    resizeObserver.observe(containerEl);

    const startTime = performance.now();
    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const elapsedSec = (now - startTime) * 0.001;

      // Smooth live gyroscope/compass tracking (dome mode)
      if (sensorTarget && viewMode === "dome" && !isDragging) {
        const dAz = ((sensorTarget.az - viewAz + 540) % 360) - 180;
        const dAlt = sensorTarget.alt - viewAlt;
        viewAz = norm360(viewAz + dAz * 0.22);
        viewAlt += dAlt * 0.22;
        notifyCamera();
      }

      // Smooth slew animation
      if (slewTarget) {
        if (viewMode === "dome") {
          let dAz = ((slewTarget.az - viewAz + 540) % 360) - 180;
          const dAlt = slewTarget.alt - viewAlt;
          const dFov = (slewTarget.fov ?? viewFov) - viewFov;
          viewAz = norm360(viewAz + dAz * 0.14);
          viewAlt += dAlt * 0.14;
          viewFov += dFov * 0.12;
          if (Math.abs(dAz) < 0.15 && Math.abs(dAlt) < 0.15 && Math.abs(dFov) < 0.2) {
            viewAz = slewTarget.az;
            viewAlt = slewTarget.alt;
            if (slewTarget.fov !== undefined) viewFov = slewTarget.fov;
            slewTarget = null;
          }
        } else {
          let dAz = ((slewTarget.az - globeAz + 540) % 360) - 180;
          const dEl = slewTarget.alt - globeEl;
          globeAz = norm360(globeAz + dAz * 0.14);
          globeEl += dEl * 0.14;
          if (Math.abs(dAz) < 0.15 && Math.abs(dEl) < 0.15) {
            globeAz = slewTarget.az;
            globeEl = slewTarget.alt;
            slewTarget = null;
          }
        }
        notifyCamera();
      }

      if (starMaterial) {
        starMaterial.uniforms.uTime.value = elapsedSec;
        starMaterial.uniforms.uFovScale.value =
          viewMode === "dome" ? Math.pow(68 / Math.max(15, viewFov), 0.35) : 0.85;
      }

      updateCameraTransform();
      if (renderer && scene && camera) {
        renderer.render(scene, camera);
      }
      renderOverlay(elapsedSec);
    };

    rafId = requestAnimationFrame(animate);
  });

  onDestroy(() => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    renderer?.dispose();
  });
</script>

<div class="starmap-viewport" bind:this={containerEl}>
  <canvas class="webgl-canvas" bind:this={webglCanvas}></canvas>
  <canvas
    class="overlay-canvas"
    class:grabbing={isDragging}
    class:pointer={hoveredTarget !== null && !isDragging}
    bind:this={overlayCanvas}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    onpointerleave={handlePointerLeave}
    onwheel={handleWheel}
  ></canvas>
</div>

<style>
  .starmap-viewport {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 480px;
    background: #030712;
    overflow: hidden;
    user-select: none;
    touch-action: none;
  }

  .webgl-canvas,
  .overlay-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }

  .overlay-canvas {
    cursor: grab;
  }

  .overlay-canvas.grabbing {
    cursor: grabbing;
  }

  .overlay-canvas.pointer {
    cursor: pointer;
  }
</style>

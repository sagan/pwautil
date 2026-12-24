import { DEG2RAD, norm360, RAD2DEG } from "./astronomy-engine";

export interface SkyOrientation {
  /** Compass azimuth in degrees [0, 360): 0 = N, 90 = E, 180 = S, 270 = W */
  azimuth: number;
  /** Elevation angle in degrees [-90, 90]: 0 = horizon, +90 = zenith */
  altitude: number;
  /** Whether the heading is anchored to magnetic/true North */
  isAbsolute: boolean;
}

interface DeviceOrientationEventWithWebkit extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

interface DeviceOrientationEventConstructorWithPermission {
  requestPermission?: () => Promise<"granted" | "denied">;
}

/**
 * Compute the sky viewing direction (azimuth, altitude) where the BACK of the phone
 * is pointing, from W3C DeviceOrientation Euler angles (alpha, beta, gamma) and optional
 * iOS webkitCompassHeading.
 */
export function deviceOrientationToSky(ev: DeviceOrientationEventWithWebkit): SkyOrientation | null {
  const beta = ev.beta;
  const gamma = ev.gamma;
  if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) {
    return null;
  }

  let alphaDeg: number | null = null;
  let isAbsolute = false;

  if (
    typeof ev.webkitCompassHeading === "number" &&
    Number.isFinite(ev.webkitCompassHeading) &&
    ev.webkitCompassHeading >= 0
  ) {
    // iOS Safari: webkitCompassHeading is clockwise from North [0, 360)
    alphaDeg = norm360(360 - ev.webkitCompassHeading);
    isAbsolute = true;
  } else if (ev.alpha !== null && Number.isFinite(ev.alpha)) {
    alphaDeg = norm360(ev.alpha);
    isAbsolute = Boolean(ev.absolute);
  }

  if (alphaDeg === null) return null;

  const a = alphaDeg * DEG2RAD;
  const b = beta * DEG2RAD;
  const g = gamma * DEG2RAD;

  const cA = Math.cos(a);
  const sA = Math.sin(a);
  const cB = Math.cos(b);
  const sB = Math.sin(b);
  const cG = Math.cos(g);
  const sG = Math.sin(g);

  // World ENU vector of device back camera (0, 0, -1) under R_z(alpha) * R_x(beta) * R_y(gamma)
  const east = -cA * sG - sA * sB * cG;
  const north = -sA * sG + cA * sB * cG;
  const up = -cB * cG;

  const altitude = Math.asin(Math.max(-1, Math.min(1, up))) * RAD2DEG;
  let azimuth = norm360(Math.atan2(east, north) * RAD2DEG);

  // Account for landscape screen rotation if applicable (only needed when not using iOS webkitCompassHeading,
  // since iOS webkitCompassHeading already adjusts for interface orientation)
  const screenAngle = getScreenOrientationAngle();
  if (screenAngle !== 0 && typeof ev.webkitCompassHeading !== "number") {
    // When holding phone in landscape, the back camera still points along (0,0,-1) in device frame,
    // which is invariant to screen rotation around the Z axis — so no azimuth offset is required!
    // (Only camera roll changes, which does not change the look-at azimuth/altitude.)
  }

  return { azimuth, altitude, isAbsolute };
}

function getScreenOrientationAngle(): number {
  if (typeof window === "undefined") return 0;
  if (window.screen?.orientation && typeof window.screen.orientation.angle === "number") {
    return window.screen.orientation.angle;
  }
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === "number" ? legacy : 0;
}

export function isOrientationSupported(): boolean {
  return typeof window !== "undefined" && "DeviceOrientationEvent" in window;
}

/**
 * Request permission on iOS 13+ Safari (must be called inside a user click/tap handler).
 * Resolves to true if permitted or if no explicit permission prompt is required.
 */
export async function requestOrientationPermission(): Promise<"granted" | "denied" | "unsupported"> {
  if (!isOrientationSupported()) return "unsupported";
  const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventConstructorWithPermission;
  if (typeof ctor?.requestPermission === "function") {
    try {
      const res = await ctor.requestPermission();
      return res === "granted" ? "granted" : "denied";
    } catch {
      return "denied";
    }
  }
  return "granted";
}

export interface OrientationTrackerHandle {
  stop: () => void;
}

/**
 * Start listening to device orientation sensors (prefers `deviceorientationabsolute` on Android,
 * falls back to `deviceorientation` for iOS / other browsers).
 */
export function startOrientationTracker(
  onUpdate: (sky: SkyOrientation) => void,
  onNoData?: () => void,
): OrientationTrackerHandle {
  let receivedAbsolute = false;
  let receivedAny = false;
  let stopped = false;

  const handleAbsolute = (ev: Event) => {
    if (stopped) return;
    const sky = deviceOrientationToSky(ev as DeviceOrientationEventWithWebkit);
    if (!sky) return;
    receivedAbsolute = true;
    receivedAny = true;
    onUpdate({ ...sky, isAbsolute: true });
  };

  const handleStandard = (ev: Event) => {
    if (stopped || receivedAbsolute) return;
    const sky = deviceOrientationToSky(ev as DeviceOrientationEventWithWebkit);
    if (!sky) return;
    receivedAny = true;
    onUpdate(sky);
  };

  window.addEventListener("deviceorientationabsolute", handleAbsolute, true);
  window.addEventListener("deviceorientation", handleStandard, true);

  // Detect desktop browsers that expose DeviceOrientationEvent but never fire sensor readings
  const noDataTimer = setTimeout(() => {
    if (!stopped && !receivedAny) {
      onNoData?.();
    }
  }, 1500);

  return {
    stop() {
      stopped = true;
      clearTimeout(noDataTimer);
      window.removeEventListener("deviceorientationabsolute", handleAbsolute, true);
      window.removeEventListener("deviceorientation", handleStandard, true);
    },
  };
}

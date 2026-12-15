export type RouteMatch =
  | { view: "home" }
  | { view: "category"; categoryId: string }
  | { view: "tool"; toolId: string }
  | { view: "history" }
  | { view: "data" };

function parsePath(pathname: string): RouteMatch {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/") return { view: "home" };
  if (clean === "/history") return { view: "history" };
  if (clean === "/data") return { view: "data" };

  const catMatch = clean.match(/^\/category\/([^/]+)$/);
  if (catMatch) return { view: "category", categoryId: decodeURIComponent(catMatch[1]) };

  const toolMatch = clean.match(/^\/tool\/([^/]+)$/);
  if (toolMatch) return { view: "tool", toolId: decodeURIComponent(toolMatch[1]) };

  return { view: "home" };
}

class RouterStore {
  pathname = $state<string>(typeof window !== "undefined" ? window.location.pathname : "/");
  search = $state<string>(typeof window !== "undefined" ? window.location.search : "");
  // Incremented when navigating or restoring history so tools can re-read params if needed
  navigationTick = $state<number>(0);

  route = $derived<RouteMatch>(parsePath(this.pathname));

  constructor() {
    if (typeof window !== "undefined") {
      window.addEventListener("popstate", () => {
        this.pathname = window.location.pathname;
        this.search = window.location.search;
        this.navigationTick += 1;
      });
    }
  }

  navigate(path: string, params?: Record<string, string | number | boolean | undefined>) {
    if (typeof window === "undefined") return;
    const url = new URL(path, window.location.origin);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }
    const nextPath = url.pathname;
    const nextSearch = url.search;
    if (nextPath === window.location.pathname && nextSearch === window.location.search) {
      return;
    }
    window.history.pushState(null, "", nextPath + nextSearch);
    this.pathname = nextPath;
    this.search = nextSearch;
    this.navigationTick += 1;
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  pushQuery(
    params: Record<string, string | number | boolean | undefined>,
    state: unknown = null,
  ) {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === "") continue;
      const str = String(v);
      if (str.length > 4096) continue;
      sp.set(k, str);
    }
    const nextSearch = sp.toString() ? `?${sp.toString()}` : "";
    window.history.pushState(state, "", window.location.pathname + nextSearch);
    this.search = nextSearch;
  }

  replaceQuery(
    params: Record<string, string | number | boolean | undefined>,
    state?: unknown,
  ) {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === "") continue;
      const str = String(v);
      // Avoid polluting URL with huge blobs (e.g. > 4KB base64 images)
      if (str.length > 4096) continue;
      sp.set(k, str);
    }
    const nextSearch = sp.toString() ? `?${sp.toString()}` : "";
    const nextState = state !== undefined ? state : window.history.state;
    if (nextSearch !== window.location.search || state !== undefined) {
      window.history.replaceState(nextState, "", window.location.pathname + nextSearch);
      this.search = nextSearch;
    }
  }

  getQueryParams(): URLSearchParams {
    return new URLSearchParams(this.search);
  }
}

export const router = new RouterStore();

type ParamValue = string | number | boolean;

/**
 * Reactive tool parameter store synced with URL query parameters via history.replaceState.
 * Reading initial values from URL query params; any mutation updates the URL cleanly
 * without creating extra browser history entries.
 */
export function createToolParams<T extends Record<string, ParamValue>>(defaults: T) {
  const initial = { ...defaults };

  function loadFromUrl(target: T) {
    const sp = router.getQueryParams();
    for (const key of Object.keys(defaults) as (keyof T)[]) {
      const raw = sp.get(String(key));
      if (raw === null) {
        target[key] = defaults[key];
        continue;
      }
      const defVal = defaults[key];
      if (typeof defVal === "boolean") {
        target[key] = (raw === "true" || raw === "1") as T[keyof T];
      } else if (typeof defVal === "number") {
        const num = Number(raw);
        target[key] = (Number.isFinite(num) ? num : defVal) as T[keyof T];
      } else {
        target[key] = raw as T[keyof T];
      }
    }
  }

  loadFromUrl(initial);
  const state = $state<T>(initial);

  let timer: ReturnType<typeof setTimeout> | null = null;

  function syncToUrl() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const toWrite: Record<string, ParamValue | undefined> = {};
      for (const key of Object.keys(defaults) as (keyof T)[]) {
        const val = state[key];
        if (val !== defaults[key]) {
          toWrite[String(key)] = val;
        }
      }
      router.replaceQuery(toWrite);
    }, 120);
  }

  function applyValues(values: Partial<Record<string, unknown>>) {
    for (const key of Object.keys(defaults) as (keyof T)[]) {
      if (key in values && values[String(key)] !== undefined) {
        const defVal = defaults[key];
        const raw = values[String(key)];
        if (typeof defVal === "boolean") {
          state[key] = Boolean(raw) as T[keyof T];
        } else if (typeof defVal === "number") {
          const num = Number(raw);
          state[key] = (Number.isFinite(num) ? num : defVal) as T[keyof T];
        } else {
          state[key] = String(raw) as T[keyof T];
        }
      }
    }
    syncToUrl();
  }

  function reset() {
    for (const key of Object.keys(defaults) as (keyof T)[]) {
      state[key] = defaults[key];
    }
    syncToUrl();
  }

  return {
    state,
    syncToUrl,
    applyValues,
    reset,
    reloadFromUrl: () => loadFromUrl(state),
  };
}

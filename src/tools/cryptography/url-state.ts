import { router } from "../../lib/router/router.svelte";

export type CryptoTab = "aes" | "chacha20" | "asymmetric" | "totp" | "pwhash" | "jwt";

export const VALID_CRYPTO_TABS: readonly CryptoTab[] = [
  "aes",
  "chacha20",
  "asymmetric",
  "totp",
  "pwhash",
  "jwt",
] as const;

type QueryValue = string | number | boolean | undefined;

let syncTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Sync the active cryptography tab and its non-sensitive, non-default parameters
 * to URL query parameters via history.replaceState.
 */
export function syncCryptoUrl(tab: CryptoTab, params: Record<string, QueryValue>): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const out: Record<string, QueryValue> = {};
    if (tab !== "aes") {
      out.tab = tab;
    }
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") {
        out[k] = v;
      }
    }
    router.replaceQuery(out);
  }, 120);
}

/**
 * Immediately replace URL query with only the new tab when user manually switches tabs,
 * clearing stale parameters from the previous tab.
 */
export function switchCryptoTabUrl(tab: CryptoTab): void {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  router.replaceQuery(tab === "aes" ? {} : { tab });
}

export function readQueryEnum<T extends string>(
  sp: URLSearchParams,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = sp.get(key);
  if (raw !== null && (allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  return fallback;
}

export function readQueryInt(
  sp: URLSearchParams,
  key: string,
  fallback: number,
  min?: number,
  max?: number,
): number {
  const raw = sp.get(key);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) return fallback;
  if (min !== undefined && n < min) return fallback;
  if (max !== undefined && n > max) return fallback;
  return n;
}

export function readQueryNumEnum<T extends number>(
  sp: URLSearchParams,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = sp.get(key);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (Number.isFinite(n) && (allowed as readonly number[]).includes(n)) {
    return n as T;
  }
  return fallback;
}

export function readQueryBool(sp: URLSearchParams, key: string, fallback: boolean): boolean {
  const raw = sp.get(key);
  if (raw === null) return fallback;
  return raw === "1" || raw === "true";
}

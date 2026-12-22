export type SavedLocation = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  timeZone: string;
  createdAt: number;
};

export type LastLocation = {
  name: string;
  lat: number;
  lng: number;
  timeZone: string;
};

const STORAGE_KEY = "pwautil:sun-calculator:locations:v1";
const LAST_LOC_KEY = "pwautil:sun-calculator:last-location:v1";

export function loadLastLocation(): LastLocation | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(LAST_LOC_KEY);
    if (!raw) return null;
    const item = JSON.parse(raw);
    if (
      item &&
      typeof item.name === "string" &&
      typeof item.lat === "number" &&
      Number.isFinite(item.lat) &&
      item.lat >= -90 &&
      item.lat <= 90 &&
      typeof item.lng === "number" &&
      Number.isFinite(item.lng) &&
      item.lng >= -180 &&
      item.lng <= 180 &&
      typeof item.timeZone === "string" &&
      item.timeZone.length > 0
    ) {
      return {
        name: item.name,
        lat: item.lat,
        lng: item.lng,
        timeZone: item.timeZone,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLastLocation(loc: LastLocation): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LAST_LOC_KEY, JSON.stringify(loc));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSavedLocations(): SavedLocation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedLocation =>
        item &&
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.lat === "number" &&
        Number.isFinite(item.lat) &&
        typeof item.lng === "number" &&
        Number.isFinite(item.lng) &&
        typeof item.timeZone === "string",
    );
  } catch {
    return [];
  }
}

export function saveSavedLocations(list: SavedLocation[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

export function addOrUpdateLocation(
  list: SavedLocation[],
  input: { id?: string; name: string; lat: number; lng: number; timeZone: string },
): { list: SavedLocation[]; saved: SavedLocation } {
  const trimmed = input.name.trim();
  const existingIdx = input.id
    ? list.findIndex((item) => item.id === input.id)
    : list.findIndex((item) => item.name.toLowerCase() === trimmed.toLowerCase());

  if (existingIdx >= 0) {
    const updated: SavedLocation = {
      ...list[existingIdx],
      name: trimmed,
      lat: input.lat,
      lng: input.lng,
      timeZone: input.timeZone,
    };
    const next = [...list];
    next[existingIdx] = updated;
    saveSavedLocations(next);
    return { list: next, saved: updated };
  }

  const created: SavedLocation = {
    id: `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    lat: input.lat,
    lng: input.lng,
    timeZone: input.timeZone,
    createdAt: Date.now(),
  };
  const next = [created, ...list];
  saveSavedLocations(next);
  return { list: next, saved: created };
}

export function removeSavedLocation(list: SavedLocation[], id: string): SavedLocation[] {
  const next = list.filter((item) => item.id !== id);
  saveSavedLocations(next);
  return next;
}

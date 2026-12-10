export type ThemeMode = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'pwautil:theme';

function loadTheme(): ThemeMode {
  if (typeof localStorage === 'undefined') return 'system';
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore
  }
  return 'system';
}

class ThemeStore {
  mode = $state<ThemeMode>(loadTheme());

  constructor() {
    if (typeof window !== 'undefined') {
      this.apply();
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (this.mode === 'system') this.apply();
      });
    }
  }

  setMode(next: ThemeMode) {
    this.mode = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    this.apply();
  }

  cycle() {
    const order: ThemeMode[] = ['system', 'light', 'dark'];
    const idx = order.indexOf(this.mode);
    this.setMode(order[(idx + 1) % order.length]);
  }

  private apply() {
    if (typeof document === 'undefined') return;
    const isDark =
      this.mode === 'dark' ||
      (this.mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  }
}

export const themeStore = new ThemeStore();

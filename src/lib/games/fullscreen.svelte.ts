class GameFullscreenStore {
  active = $state(false);
  private targetEl: HTMLElement | null = null;
  private nativeFullscreen = false;

  attach(el: HTMLElement | null) {
    this.targetEl = el;
    if (!el) {
      this.active = false;
      this.nativeFullscreen = false;
      return;
    }
    this.syncFromDocument();
  }

  syncFromDocument() {
    if (typeof document === "undefined") return;
    const isNative = Boolean(document.fullscreenElement && document.fullscreenElement === this.targetEl);
    if (this.nativeFullscreen && !isNative) {
      this.nativeFullscreen = false;
      this.active = false;
    } else if (isNative) {
      this.nativeFullscreen = true;
      this.active = true;
    }
  }

  async enter() {
    if (typeof document === "undefined") return;
    const el = this.targetEl;
    if (el && typeof el.requestFullscreen === "function") {
      try {
        await el.requestFullscreen();
        this.nativeFullscreen = true;
        this.active = true;
        return;
      } catch {
        // Fallback to CSS viewport fullscreen below
      }
    }
    this.nativeFullscreen = false;
    this.active = true;
  }

  async exit() {
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
    this.nativeFullscreen = false;
    this.active = false;
  }

  async toggle() {
    if (this.active) {
      await this.exit();
    } else {
      await this.enter();
    }
  }
}

export const gameFullscreen = new GameFullscreenStore();

import { registerSW } from "virtual:pwa-register";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

class PwaStore {
  offlineReady = $state(false);
  needRefresh = $state(false);
  isOnline = $state(typeof navigator !== "undefined" ? navigator.onLine : true);
  canInstall = $state(false);

  private updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
  private deferredPrompt: BeforeInstallPromptEvent | null = null;

  constructor() {
    if (typeof window === "undefined") return;

    window.addEventListener("online", () => {
      this.isOnline = true;
    });
    window.addEventListener("offline", () => {
      this.isOnline = false;
    });

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.canInstall = true;
    });

    window.addEventListener("appinstalled", () => {
      this.deferredPrompt = null;
      this.canInstall = false;
    });

    this.updateSW = registerSW({
      immediate: true,
      onOfflineReady: () => {
        this.offlineReady = true;
      },
      onNeedRefresh: () => {
        this.needRefresh = true;
      },
    });
  }

  async reloadForUpdate() {
    if (this.updateSW) {
      await this.updateSW(true);
    } else {
      window.location.reload();
    }
  }

  async promptInstall() {
    if (!this.deferredPrompt) return;
    await this.deferredPrompt.prompt();
    const { outcome } = await this.deferredPrompt.userChoice;
    if (outcome === "accepted") {
      this.deferredPrompt = null;
      this.canInstall = false;
    }
  }
}

export const pwaStore = new PwaStore();

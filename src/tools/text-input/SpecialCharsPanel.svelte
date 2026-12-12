<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import { SPECIAL_CHAR_CATEGORIES, type SpecialCharItem } from "./special-chars";

  interface Props {
    activeCat: string;
    onchangecat: (cat: string) => void;
    oninsert: (char: string) => void;
  }

  let { activeCat, onchangecat, oninsert }: Props = $props();

  const RECENT_KEY = "pwautil_text_input_recent_chars_v1";

  function loadRecent(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string").slice(0, 32);
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  }

  let query = $state("");
  let recentChars = $state<string[]>(loadRecent());
  let ctxMenu = $state<{ char: string; x: number; y: number } | null>(null);
  let copiedChar = $state("");

  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressStart = { x: 0, y: 0 };
  let suppressNextClick = false;

  let visibleItems = $derived.by((): SpecialCharItem[] => {
    const q = query.trim().toLowerCase();
    if (q) {
      const out: SpecialCharItem[] = [];
      const seen = new Set<string>();
      for (const cat of SPECIAL_CHAR_CATEGORIES) {
        for (const item of cat.items) {
          if (item.char.includes(q) || item.name.toLowerCase().includes(q)) {
            if (!seen.has(item.char)) {
              seen.add(item.char);
              out.push(item);
            }
          }
        }
      }
      return out;
    }

    if (activeCat === "recent") {
      return recentChars.map((c) => ({ char: c, name: c }));
    }

    const cat = SPECIAL_CHAR_CATEGORIES.find((c) => c.id === activeCat);
    return cat ? cat.items : [];
  });

  function recordRecent(char: string) {
    const next = [char, ...recentChars.filter((c) => c !== char)].slice(0, 32);
    recentChars = next;
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }

  function handleSelect(char: string) {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    ctxMenu = null;
    oninsert(char);
    recordRecent(char);
  }

  function openContextMenu(char: string, clientX: number, clientY: number) {
    const menuWidth = 148;
    const menuHeight = 44;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const x = Math.max(8, Math.min(clientX, vw - menuWidth - 8));
    const y = Math.max(8, Math.min(clientY, vh - menuHeight - 8));
    ctxMenu = { char, x, y };
  }

  function handleTileContextMenu(e: MouseEvent, char: string) {
    e.preventDefault();
    openContextMenu(char, e.clientX, e.clientY);
  }

  function clearLongPressTimer() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function handleTileTouchStart(e: TouchEvent, char: string) {
    clearLongPressTimer();
    const touch = e.touches[0];
    if (!touch) return;
    longPressStart = { x: touch.clientX, y: touch.clientY };
    const targetX = touch.clientX;
    const targetY = touch.clientY;
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      suppressNextClick = true;
      openContextMenu(char, targetX, targetY);
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(10);
      }
    }, 450);
  }

  function handleTileTouchMove(e: TouchEvent) {
    if (!longPressTimer) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - longPressStart.x;
    const dy = touch.clientY - longPressStart.y;
    if (Math.hypot(dx, dy) > 10) {
      clearLongPressTimer();
    }
  }

  function handleTileTouchEnd() {
    clearLongPressTimer();
  }

  async function handleCopyFromMenu() {
    if (!ctxMenu) return;
    const targetChar = ctxMenu.char;
    ctxMenu = null;
    const ok = await copyToClipboard(targetChar);
    if (ok) {
      recordRecent(targetChar);
      copiedChar = targetChar;
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copiedChar = "";
      }, 1500);
    }
  }

  function handleWindowPointerDown(e: PointerEvent) {
    if (!ctxMenu) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".char-ctx-menu")) return;
    ctxMenu = null;
  }

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape" && ctxMenu) {
      ctxMenu = null;
    }
  }

  onDestroy(() => {
    clearLongPressTimer();
    if (copiedTimer) clearTimeout(copiedTimer);
  });
</script>

<svelte:window
  onpointerdown={handleWindowPointerDown}
  onkeydown={handleWindowKeyDown}
  onscroll={() => (ctxMenu = null)}
  onresize={() => (ctxMenu = null)}
/>

<div class="panel special-panel">
  <div class="special-header">
    <div class="cat-tabs" role="tablist">
      <button
        type="button"
        class="tab-btn"
        class:active={activeCat === "recent" && !query}
        onclick={() => {
          onchangecat("recent");
          query = "";
        }}
      >
        {t("textInput.chars.recent")}
        {#if recentChars.length > 0}
          <span class="badge">{recentChars.length}</span>
        {/if}
      </button>
      {#each SPECIAL_CHAR_CATEGORIES as cat}
        <button
          type="button"
          class="tab-btn"
          class:active={activeCat === cat.id && !query}
          onclick={() => {
            onchangecat(cat.id);
            query = "";
          }}
        >
          {t(cat.labelKey)}
        </button>
      {/each}
    </div>

    <div class="header-right">
      {#if copiedChar}
        <span class="copied-toast">
          <Icon name="check" size={13} />
          <span>{t("common.copied")}: {copiedChar}</span>
        </span>
      {/if}
      <div class="search-wrap">
        <input
          type="search"
          class="input search-input"
          bind:value={query}
          placeholder={t("textInput.chars.searchPlaceholder")}
        />
      </div>
    </div>
  </div>

  {#if visibleItems.length === 0}
    <div class="empty-hint">
      {activeCat === "recent" && !query ? t("textInput.chars.noRecent") : t("textInput.chars.noMatch")}
    </div>
  {:else}
    <div class="char-grid" onscroll={() => (ctxMenu = null)}>
      {#each visibleItems as item (item.char + item.name)}
        <button
          type="button"
          class="char-tile"
          title={item.name}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => handleSelect(item.char)}
          oncontextmenu={(e) => handleTileContextMenu(e, item.char)}
          ontouchstart={(e) => handleTileTouchStart(e, item.char)}
          ontouchmove={handleTileTouchMove}
          ontouchend={handleTileTouchEnd}
          ontouchcancel={handleTileTouchEnd}
        >
          {item.char}
        </button>
      {/each}
    </div>
  {/if}
</div>

{#if ctxMenu}
  <div
    class="char-ctx-menu"
    role="menu"
    style="left: {ctxMenu.x}px; top: {ctxMenu.y}px;"
  >
    <button
      type="button"
      class="char-ctx-item"
      role="menuitem"
      onmousedown={(e) => e.preventDefault()}
      onclick={handleCopyFromMenu}
    >
      <Icon name="copy" size={14} />
      <span>{t("common.copy")}</span>
      <span class="char-ctx-preview">{ctxMenu.char}</span>
    </button>
  </div>
{/if}

<style>
  .special-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .special-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .cat-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    transition: all 0.15s;
  }

  .tab-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .tab-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .header-right {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
  }

  .copied-toast {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 9px;
    border-radius: 999px;
    background: var(--success-soft);
    color: var(--success);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .search-wrap {
    width: 210px;
    max-width: 100%;
  }

  .search-input {
    padding: 5px 10px;
    font-size: 12px;
  }

  .char-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(42px, 1fr));
    gap: 6px;
    max-height: 240px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .char-tile {
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 18px;
    line-height: 1;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transition:
      background 0.12s,
      border-color 0.12s,
      transform 0.08s;
  }

  .char-tile:hover {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .char-tile:active {
    transform: scale(0.93);
  }

  .empty-hint {
    padding: 20px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }

  .char-ctx-menu {
    position: fixed;
    z-index: 1000;
    min-width: 132px;
    padding: 4px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    box-shadow: var(--shadow-lg);
  }

  .char-ctx-item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    transition: background 0.12s;
  }

  .char-ctx-item:hover {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .char-ctx-preview {
    margin-left: auto;
    font-size: 16px;
    line-height: 1;
  }
</style>

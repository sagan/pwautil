<script lang="ts">
  import { t } from "../../lib/i18n/i18n.svelte";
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

  function handleSelect(char: string) {
    oninsert(char);
    const next = [char, ...recentChars.filter((c) => c !== char)].slice(0, 32);
    recentChars = next;
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }
</script>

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

    <div class="search-wrap">
      <input
        type="search"
        class="input search-input"
        bind:value={query}
        placeholder={t("textInput.chars.searchPlaceholder")}
      />
    </div>
  </div>

  {#if visibleItems.length === 0}
    <div class="empty-hint">
      {activeCat === "recent" && !query ? t("textInput.chars.noRecent") : t("textInput.chars.noMatch")}
    </div>
  {:else}
    <div class="char-grid">
      {#each visibleItems as item (item.char + item.name)}
        <button
          type="button"
          class="char-tile"
          title={item.name}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => handleSelect(item.char)}
        >
          {item.char}
        </button>
      {/each}
    </div>
  {/if}
</div>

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
</style>

<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { parseHexBytes, parseHexPattern, type SearchMatch } from "./hex-document";

  export type SearchMode = "hex" | "text";

  interface Props {
    open: boolean;
    showReplace: boolean;
    mode: SearchMode;
    query: string;
    replaceText: string;
    caseSensitive: boolean;
    useRegex: boolean;
    searching: boolean;
    progress: number;
    matches: SearchMatch[];
    truncated: boolean;
    activeMatchIndex: number;
    error: string;
    onClose: () => void;
    onToggleReplace: () => void;
    onModeChange: (mode: SearchMode) => void;
    onQueryChange: (val: string) => void;
    onReplaceTextChange: (val: string) => void;
    onCaseSensitiveChange: (val: boolean) => void;
    onUseRegexChange: (val: boolean) => void;
    onSearch: () => void;
    onCancelSearch: () => void;
    onPrevMatch: () => void;
    onNextMatch: () => void;
    onReplaceOne: () => void;
    onReplaceAll: () => void;
  }

  let {
    open,
    showReplace,
    mode,
    query,
    replaceText,
    caseSensitive,
    useRegex,
    searching,
    progress,
    matches,
    truncated,
    activeMatchIndex,
    error,
    onClose,
    onToggleReplace,
    onModeChange,
    onQueryChange,
    onReplaceTextChange,
    onCaseSensitiveChange,
    onUseRegexChange,
    onSearch,
    onCancelSearch,
    onPrevMatch,
    onNextMatch,
    onReplaceOne,
    onReplaceAll,
  }: Props = $props();

  let findInputEl = $state<HTMLInputElement | null>(null);

  let hexQueryValid = $derived(mode !== "hex" || !query.trim() || parseHexPattern(query) !== null);
  let hexReplaceValid = $derived(mode !== "hex" || !replaceText.trim() || parseHexBytes(replaceText) !== null);

  export function focusFind() {
    requestAnimationFrame(() => {
      findInputEl?.focus();
      findInputEl?.select();
    });
  }

  $effect(() => {
    if (open) {
      focusFind();
    }
  });
</script>

{#if open}
  <div class="find-widget" role="search" aria-label={t("hex.find.title")}>
    <div class="find-row">
      <button
        type="button"
        class="expand-btn"
        title={t("hex.find.toggleReplace")}
        aria-expanded={showReplace}
        onclick={onToggleReplace}
      >
        <Icon name={showReplace ? "chevron-down" : "chevron-right"} size={14} />
      </button>

      <div class="mode-pills">
        <button
          type="button"
          class="mode-pill"
          class:active={mode === "hex"}
          onclick={() => onModeChange("hex")}
        >
          Hex
        </button>
        <button
          type="button"
          class="mode-pill"
          class:active={mode === "text"}
          onclick={() => onModeChange("text")}
        >
          {t("hex.find.text")}
        </button>
      </div>

      <div class="input-wrap">
        <input
          bind:this={findInputEl}
          type="text"
          class="find-input mono"
          class:invalid={!hexQueryValid || !!error}
          value={query}
          placeholder={mode === "hex" ? t("hex.find.hexPlaceholder") : t("hex.find.textPlaceholder")}
          oninput={(e) => onQueryChange(e.currentTarget.value)}
          onkeydown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              if (e.shiftKey) {
                onPrevMatch();
              } else if (matches.length > 0 && !searching) {
                onNextMatch();
              } else {
                onSearch();
              }
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
        />
        {#if mode === "text"}
          <button
            type="button"
            class="opt-btn"
            class:active={caseSensitive}
            title={t("hex.find.caseSensitive")}
            onclick={() => onCaseSensitiveChange(!caseSensitive)}
          >
            Aa
          </button>
          <button
            type="button"
            class="opt-btn"
            class:active={useRegex}
            title={t("hex.find.regex")}
            onclick={() => onUseRegexChange(!useRegex)}
          >
            .*
          </button>
        {/if}
      </div>

      <div class="find-controls">
        {#if searching}
          <span class="match-count mono">{Math.round(progress * 100)}%</span>
          <button type="button" class="btn btn-sm btn-ghost" onclick={onCancelSearch}>
            {t("common.cancel")}
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-sm btn-primary"
            disabled={!query.trim() || !hexQueryValid}
            onclick={onSearch}
          >
            {t("hex.find.search")}
          </button>
          <span class="match-count mono">
            {#if matches.length > 0}
              {activeMatchIndex + 1}/{matches.length}{truncated ? "+" : ""}
            {:else if query.trim()}
              0/0
            {/if}
          </span>
          <button
            type="button"
            class="icon-btn-sm"
            disabled={matches.length === 0}
            title={t("hex.find.prev")}
            onclick={onPrevMatch}
          >
            ↑
          </button>
          <button
            type="button"
            class="icon-btn-sm"
            disabled={matches.length === 0}
            title={t("hex.find.next")}
            onclick={onNextMatch}
          >
            ↓
          </button>
        {/if}
        <button type="button" class="icon-btn-sm" title={t("nav.close")} onclick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>

    {#if showReplace}
      <div class="find-row replace-row">
        <div class="replace-spacer"></div>
        <div class="input-wrap">
          <input
            type="text"
            class="find-input mono"
            class:invalid={!hexReplaceValid}
            value={replaceText}
            placeholder={mode === "hex" ? t("hex.find.replaceHexPlaceholder") : t("hex.find.replaceTextPlaceholder")}
            oninput={(e) => onReplaceTextChange(e.currentTarget.value)}
            onkeydown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                onReplaceOne();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
        </div>
        <div class="find-controls">
          <button
            type="button"
            class="btn btn-sm"
            disabled={matches.length === 0 || !hexReplaceValid || searching}
            onclick={onReplaceOne}
          >
            {t("hex.find.replace")}
          </button>
          <button
            type="button"
            class="btn btn-sm"
            disabled={matches.length === 0 || !hexReplaceValid || searching}
            onclick={onReplaceAll}
          >
            {t("hex.find.replaceAll")}
          </button>
        </div>
      </div>
    {/if}

    {#if searching}
      <div class="progress-track">
        <div class="progress-fill" style="width: {Math.round(progress * 100)}%"></div>
      </div>
    {/if}

    {#if error}
      <div class="find-error">{error}</div>
    {:else if !hexQueryValid}
      <div class="find-error">{t("hex.find.invalidHex")}</div>
    {:else if showReplace && !hexReplaceValid}
      <div class="find-error">{t("hex.find.invalidReplaceHex")}</div>
    {/if}
  </div>
{/if}

<style>
  .find-widget {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border);
    box-shadow: var(--shadow-sm);
  }

  .find-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .expand-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    padding: 0;
  }

  .expand-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .replace-spacer {
    width: 24px;
    flex-shrink: 0;
  }

  .mode-pills {
    display: inline-flex;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 2px;
    gap: 2px;
    flex-shrink: 0;
  }

  .mode-pill {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 11px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 3px;
  }

  .mode-pill.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .input-wrap {
    flex: 1;
    min-width: 180px;
    display: flex;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 5px;
    padding-right: 4px;
  }

  .input-wrap:focus-within {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .find-input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    padding: 5px 8px;
    font-size: 12px;
    color: var(--text);
    outline: none;
  }

  .find-input.invalid {
    color: var(--danger);
  }

  .opt-btn {
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 600;
    padding: 2px 5px;
    border-radius: 3px;
  }

  .opt-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .opt-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .find-controls {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .match-count {
    min-width: 56px;
    text-align: center;
    font-size: 11px;
    color: var(--text-muted);
  }

  .icon-btn-sm {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    padding: 0;
  }

  .icon-btn-sm:hover:not(:disabled) {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .icon-btn-sm:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .progress-track {
    height: 3px;
    background: var(--bg-subtle);
    border-radius: 999px;
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.1s linear;
  }

  .find-error {
    font-size: 11px;
    color: var(--danger);
    padding-left: 30px;
  }
</style>

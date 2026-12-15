<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  interface Props {
    findQuery: string;
    replaceText: string;
    showReplace: boolean;
    caseSensitive: boolean;
    wholeWord: boolean;
    useRegex: boolean;
    matchCount: number;
    activeMatchIndex: number;
    regexError: string;
    onFindQueryChange: (val: string) => void;
    onReplaceTextChange: (val: string) => void;
    onToggleReplace: () => void;
    onToggleCase: () => void;
    onToggleWholeWord: () => void;
    onToggleRegex: () => void;
    onPrev: () => void;
    onNext: () => void;
    onReplaceOne: () => void;
    onReplaceAll: () => void;
    onClose: () => void;
  }

  let {
    findQuery,
    replaceText,
    showReplace,
    caseSensitive,
    wholeWord,
    useRegex,
    matchCount,
    activeMatchIndex,
    regexError,
    onFindQueryChange,
    onReplaceTextChange,
    onToggleReplace,
    onToggleCase,
    onToggleWholeWord,
    onToggleRegex,
    onPrev,
    onNext,
    onReplaceOne,
    onReplaceAll,
    onClose,
  }: Props = $props();

  let findInputEl = $state<HTMLInputElement | null>(null);

  export function focusFind() {
    findInputEl?.focus();
    findInputEl?.select();
  }

  function handleFindKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        onPrev();
      } else {
        onNext();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  function handleReplaceKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      onReplaceOne();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }
</script>

<div class="find-bar" role="region" aria-label={t("te.findReplace")}>
  <div class="find-row">
    <button
      type="button"
      class="btn btn-sm btn-ghost toggle-replace-btn"
      onclick={onToggleReplace}
      title={t("te.toggleReplace")}
      aria-expanded={showReplace}
    >
      <Icon name={showReplace ? "chevron-down" : "chevron-right"} size={14} />
    </button>

    <div class="find-input-wrap" class:has-error={Boolean(regexError)}>
      <input
        bind:this={findInputEl}
        type="text"
        class="find-input mono"
        value={findQuery}
        oninput={(e) => onFindQueryChange((e.currentTarget as HTMLInputElement).value)}
        onkeydown={handleFindKeydown}
        placeholder={t("te.findPlaceholder")}
        aria-label={t("te.findPlaceholder")}
      />
      <div class="find-opts">
        <button
          type="button"
          class="opt-btn"
          class:active={caseSensitive}
          onclick={onToggleCase}
          title={t("te.matchCase")}
        >
          Aa
        </button>
        <button
          type="button"
          class="opt-btn"
          class:active={wholeWord}
          onclick={onToggleWholeWord}
          title={t("te.wholeWord")}
        >
          \b
        </button>
        <button
          type="button"
          class="opt-btn"
          class:active={useRegex}
          onclick={onToggleRegex}
          title={t("te.useRegex")}
        >
          .*
        </button>
      </div>
    </div>

    <span class="match-count mono">
      {#if regexError}
        <span class="err-text">{t("te.invalidRegex")}</span>
      {:else if !findQuery}
        —
      {:else if matchCount === 0}
        {t("te.noMatches")}
      {:else}
        {activeMatchIndex + 1} / {matchCount}
      {/if}
    </span>

    <div class="find-actions">
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={onPrev}
        disabled={matchCount === 0}
        title={t("te.prevMatch")}
      >
        ↑
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={onNext}
        disabled={matchCount === 0}
        title={t("te.nextMatch")}
      >
        ↓
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={onClose}
        title={t("te.closeFind")}
        aria-label={t("te.closeFind")}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  </div>

  {#if showReplace}
    <div class="find-row replace-row">
      <div class="replace-spacer"></div>
      <div class="find-input-wrap">
        <input
          type="text"
          class="find-input mono"
          value={replaceText}
          oninput={(e) => onReplaceTextChange((e.currentTarget as HTMLInputElement).value)}
          onkeydown={handleReplaceKeydown}
          placeholder={t("te.replacePlaceholder")}
          aria-label={t("te.replacePlaceholder")}
        />
      </div>
      <div class="replace-actions">
        <button
          type="button"
          class="btn btn-sm"
          onclick={onReplaceOne}
          disabled={matchCount === 0}
        >
          {t("te.replace")}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={onReplaceAll}
          disabled={matchCount === 0}
        >
          {t("te.replaceAll")}
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .find-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .find-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .toggle-replace-btn {
    padding: 4px;
    width: 24px;
    height: 24px;
    flex-shrink: 0;
  }

  .replace-spacer {
    width: 24px;
    flex-shrink: 0;
  }

  .find-input-wrap {
    display: flex;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 2px 4px 2px 8px;
    flex: 1;
    min-width: 180px;
    max-width: 360px;
  }

  .find-input-wrap:focus-within {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .find-input-wrap.has-error {
    border-color: var(--danger);
  }

  .find-input {
    border: none;
    background: transparent;
    outline: none;
    flex: 1;
    min-width: 0;
    font-size: 12px;
    padding: 3px 0;
    color: var(--text);
  }

  .find-opts {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: 4px;
  }

  .opt-btn {
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
    line-height: 1.4;
  }

  .opt-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .opt-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: color-mix(in srgb, var(--primary) 35%, transparent);
  }

  .match-count {
    font-size: 12px;
    color: var(--text-muted);
    min-width: 68px;
    text-align: center;
  }

  .err-text {
    color: var(--danger);
  }

  .find-actions,
  .replace-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
</style>

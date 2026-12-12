<script lang="ts">
  import { t } from "../../lib/i18n/i18n.svelte";
  import type { ImeLang } from "./ime-engine";
  import { schemeUsesSemicolon, type ZhPinyinScheme } from "./shuangpin";

  export type VirtualImeMode = "en" | ImeLang;

  interface Props {
    imeMode: VirtualImeMode;
    zhScheme: ZhPinyinScheme;
    onkey: (key: string) => void;
    onchangemode: (mode: VirtualImeMode) => void;
  }

  let { imeMode, zhScheme, onkey, onchangemode }: Props = $props();

  let layer = $state<"alpha" | "symbol">("alpha");
  let shift = $state(false);
  let capsLock = $state(false);

  const ALPHA_ROWS = [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["z", "x", "c", "v", "b", "n", "m"],
  ];

  const SYMBOL_ROWS = [
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
    ["-", "/", ":", ";", "(", ")", "$", "&", "@", '"'],
    [".", ",", "?", "!", "'", "[", "]", "{", "}", "#"],
  ];

  const IME_OPTIONS: { id: VirtualImeMode; label: string }[] = [
    { id: "en", label: "EN" },
    { id: "zh-CN", label: "简" },
    { id: "zh-TW", label: "繁" },
    { id: "ja-kanji", label: "漢字" },
    { id: "ja-hiragana", label: "ひら" },
    { id: "ja-katakana", label: "カタ" },
  ];

  let isUpper = $derived(shift || capsLock);
  let showSemicolonKey = $derived(
    (imeMode === "zh-CN" || imeMode === "zh-TW") && schemeUsesSemicolon(zhScheme)
  );

  function pressChar(ch: string) {
    const out = layer === "alpha" && isUpper ? ch.toUpperCase() : ch;
    onkey(out);
    if (shift && !capsLock) {
      shift = false;
    }
  }

  function handleShift() {
    if (capsLock) {
      capsLock = false;
      shift = false;
    } else if (shift) {
      capsLock = true;
    } else {
      shift = true;
    }
  }

  function preventFocusLoss(e: Event) {
    e.preventDefault();
  }
</script>

<div class="vkb-container" role="group" aria-label={t("textInput.mode.virtual")}>
  <div class="vkb-top-bar">
    <div class="vkb-mode-pills">
      {#each IME_OPTIONS as opt}
        <button
          type="button"
          class="vkb-pill"
          class:active={imeMode === opt.id}
          onmousedown={preventFocusLoss}
          onclick={() => onchangemode(opt.id)}
        >
          {opt.label}
        </button>
      {/each}
    </div>

    <div class="vkb-nav-keys">
      <button
        type="button"
        class="vkb-mini-btn"
        title={t("textInput.vkb.cursorLeft")}
        onmousedown={preventFocusLoss}
        onclick={() => onkey("ArrowLeft")}
      >
        ←
      </button>
      <button
        type="button"
        class="vkb-mini-btn"
        title={t("textInput.vkb.cursorRight")}
        onmousedown={preventFocusLoss}
        onclick={() => onkey("ArrowRight")}
      >
        →
      </button>
    </div>
  </div>

  {#if layer === "alpha"}
    <div class="vkb-rows">
      <div class="vkb-row">
        {#each ALPHA_ROWS[0] as ch}
          <button
            type="button"
            class="vkb-key"
            onmousedown={preventFocusLoss}
            onclick={() => pressChar(ch)}
          >
            {isUpper ? ch.toUpperCase() : ch}
          </button>
        {/each}
      </div>

      <div class="vkb-row" class:vkb-row-indent={!showSemicolonKey}>
        {#each ALPHA_ROWS[1] as ch}
          <button
            type="button"
            class="vkb-key"
            onmousedown={preventFocusLoss}
            onclick={() => pressChar(ch)}
          >
            {isUpper ? ch.toUpperCase() : ch}
          </button>
        {/each}
        {#if showSemicolonKey}
          <button
            type="button"
            class="vkb-key vkb-key-semi"
            title="ing"
            onmousedown={preventFocusLoss}
            onclick={() => onkey(";")}
          >
            ;
          </button>
        {/if}
      </div>

      <div class="vkb-row">
        <button
          type="button"
          class="vkb-key vkb-key-fn"
          class:fn-active={shift || capsLock}
          onmousedown={preventFocusLoss}
          onclick={handleShift}
          title={capsLock ? "CAPS LOCK" : "Shift"}
        >
          {capsLock ? "⇪" : "⇧"}
        </button>
        {#each ALPHA_ROWS[2] as ch}
          <button
            type="button"
            class="vkb-key"
            onmousedown={preventFocusLoss}
            onclick={() => pressChar(ch)}
          >
            {isUpper ? ch.toUpperCase() : ch}
          </button>
        {/each}
        <button
          type="button"
          class="vkb-key vkb-key-fn"
          onmousedown={preventFocusLoss}
          onclick={() => onkey("Backspace")}
          aria-label="Backspace"
        >
          ⌫
        </button>
      </div>
    </div>
  {:else}
    <div class="vkb-rows">
      {#each SYMBOL_ROWS as row, rIdx}
        <div class="vkb-row">
          {#each row as ch}
            <button
              type="button"
              class="vkb-key"
              onmousedown={preventFocusLoss}
              onclick={() => pressChar(ch)}
            >
              {ch}
            </button>
          {/each}
          {#if rIdx === 2}
            <button
              type="button"
              class="vkb-key vkb-key-fn"
              onmousedown={preventFocusLoss}
              onclick={() => onkey("Backspace")}
              aria-label="Backspace"
            >
              ⌫
            </button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  <div class="vkb-row vkb-bottom-row">
    <button
      type="button"
      class="vkb-key vkb-key-fn vkb-key-wide"
      onmousedown={preventFocusLoss}
      onclick={() => (layer = layer === "alpha" ? "symbol" : "alpha")}
    >
      {layer === "alpha" ? "?123" : "ABC"}
    </button>

    <button
      type="button"
      class="vkb-key vkb-key-punct"
      onmousedown={preventFocusLoss}
      onclick={() => onkey(",")}
    >
      {imeMode === "en" ? "," : imeMode.startsWith("ja") ? "、" : "，"}
    </button>

    <button
      type="button"
      class="vkb-key vkb-key-space"
      onmousedown={preventFocusLoss}
      onclick={() => onkey(" ")}
    >
      {t("textInput.vkb.space")}
    </button>

    <button
      type="button"
      class="vkb-key vkb-key-punct"
      onmousedown={preventFocusLoss}
      onclick={() => onkey(".")}
    >
      {imeMode === "en" ? "." : "。"}
    </button>

    <button
      type="button"
      class="vkb-key vkb-key-enter vkb-key-wide"
      onmousedown={preventFocusLoss}
      onclick={() => onkey("Enter")}
    >
      ⏎
    </button>
  </div>
</div>

<style>
  .vkb-container {
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: 10px;
    box-shadow: var(--shadow-md);
    display: flex;
    flex-direction: column;
    gap: 7px;
    user-select: none;
    touch-action: manipulation;
  }

  .vkb-top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--border);
  }

  .vkb-mode-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .vkb-pill {
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
    transition: all 0.12s;
  }

  .vkb-pill.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .vkb-nav-keys {
    display: flex;
    gap: 4px;
  }

  .vkb-mini-btn {
    padding: 3px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 13px;
  }

  .vkb-mini-btn:active {
    background: var(--bg-hover);
  }

  .vkb-rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .vkb-row {
    display: flex;
    justify-content: center;
    gap: 5px;
  }

  .vkb-row-indent {
    padding: 0 4%;
  }

  .vkb-key {
    flex: 1 1 0;
    min-width: 0;
    height: 44px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 16px;
    font-weight: 500;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 1px 0 var(--border-strong);
    transition:
      background 0.08s,
      transform 0.06s;
  }

  .vkb-key:hover {
    background: var(--bg-subtle);
  }

  .vkb-key:active {
    background: var(--primary-soft);
    border-color: var(--primary);
    transform: translateY(1px);
  }

  .vkb-key-fn {
    flex: 1.4 1 0;
    background: var(--bg-subtle);
    font-size: 14px;
    font-weight: 600;
  }

  .vkb-key-fn.fn-active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .vkb-bottom-row {
    margin-top: 1px;
  }

  .vkb-key-wide {
    flex: 1.5 1 0;
  }

  .vkb-key-punct {
    flex: 0.9 1 0;
    background: var(--bg-subtle);
  }

  .vkb-key-space {
    flex: 4.5 1 0;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .vkb-key-enter {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .vkb-key-enter:hover {
    background: var(--primary-hover);
  }

  @media (max-width: 600px) {
    .vkb-container {
      padding: 8px 6px;
      gap: 5px;
    }

    .vkb-row {
      gap: 3px;
    }

    .vkb-key {
      height: 42px;
      font-size: 15px;
      border-radius: 6px;
    }
  }
</style>

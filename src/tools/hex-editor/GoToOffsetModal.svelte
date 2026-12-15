<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { parseOffsetInput, type OffsetRadix } from "./hex-helpers";

  interface Props {
    open: boolean;
    currentOffset: number;
    fileSize: number;
    defaultRadix: OffsetRadix;
    onClose: () => void;
    onJump: (offset: number) => void;
  }

  let { open, currentOffset, fileSize, defaultRadix, onClose, onJump }: Props = $props();

  let inputVal = $state("");
  let inputEl = $state<HTMLInputElement | null>(null);
  let error = $state("");

  $effect(() => {
    if (open) {
      inputVal = defaultRadix === "hex" ? `0x${currentOffset.toString(16).toUpperCase()}` : String(currentOffset);
      error = "";
      requestAnimationFrame(() => {
        inputEl?.focus();
        inputEl?.select();
      });
    }
  });

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    const target = parseOffsetInput(inputVal, currentOffset, fileSize, defaultRadix);
    if (target === null) {
      error = t("hex.goto.invalid");
      return;
    }
    onJump(target);
    onClose();
  }
</script>

{#if open}
  <div
    class="modal-backdrop"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div class="modal-card" role="dialog" aria-modal="true" aria-label={t("hex.goto.title")}>
      <div class="modal-header">
        <h3>{t("hex.goto.title")}</h3>
        <button type="button" class="btn btn-sm btn-ghost" onclick={onClose} aria-label={t("nav.close")}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <form class="modal-body" onsubmit={handleSubmit}>
        <div class="field-group">
          <label class="field-label" for="hex-goto-input">{t("hex.goto.label")}</label>
          <input
            bind:this={inputEl}
            id="hex-goto-input"
            type="text"
            class="input mono"
            bind:value={inputVal}
            placeholder="0x100 / 256 / +16 / 50%"
            onkeydown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <span class="hint">{t("hex.goto.hint")}</span>
        </div>

        {#if error}
          <div class="alert alert-error">{error}</div>
        {/if}

        <div class="modal-footer">
          <button type="button" class="btn" onclick={onClose}>{t("common.cancel")}</button>
          <button type="submit" class="btn btn-primary">{t("hex.goto.jump")}</button>
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 60;
  }

  .modal-card {
    width: 100%;
    max-width: 380px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }

  .modal-header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .modal-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
  }

  .hint {
    font-size: 11px;
    color: var(--text-muted);
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>

<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { parseHexBytes } from "./hex-document";
  import { decodeBase64ToBytes } from "./hex-helpers";

  type InitMode = "zeros" | "hex" | "text" | "base64";

  interface Props {
    open: boolean;
    onClose: () => void;
    onCreate: (data: Uint8Array, fileName: string) => void;
  }

  let { open, onClose, onCreate }: Props = $props();

  let fileName = $state("untitled.bin");
  let initMode = $state<InitMode>("zeros");
  let byteSize = $state(256);
  let fillHex = $state("00");
  let rawInput = $state("");
  let error = $state("");

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    const name = fileName.trim() || "untitled.bin";

    if (initMode === "zeros") {
      const size = Math.max(0, Math.min(Math.floor(Number(byteSize) || 0), 64 * 1024 * 1024));
      const fillParsed = parseHexBytes(fillHex.trim() || "00");
      if (!fillParsed || fillParsed.length !== 1) {
        error = t("hex.newFile.invalidFillByte");
        return;
      }
      const buf = new Uint8Array(size);
      if (fillParsed[0] !== 0) buf.fill(fillParsed[0]);
      onCreate(buf, name);
      onClose();
      return;
    }

    if (initMode === "hex") {
      const parsed = parseHexBytes(rawInput);
      if (!parsed) {
        error = t("hex.newFile.invalidHex");
        return;
      }
      onCreate(parsed, name);
      onClose();
      return;
    }

    if (initMode === "text") {
      const buf = new TextEncoder().encode(rawInput);
      onCreate(buf, name);
      onClose();
      return;
    }

    if (initMode === "base64") {
      const parsed = decodeBase64ToBytes(rawInput);
      if (!parsed) {
        error = t("hex.newFile.invalidBase64");
        return;
      }
      onCreate(parsed, name);
      onClose();
    }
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
    <div class="modal-card" role="dialog" aria-modal="true" aria-label={t("hex.newFile.title")}>
      <div class="modal-header">
        <h3>{t("hex.newFile.title")}</h3>
        <button type="button" class="btn btn-sm btn-ghost" onclick={onClose} aria-label={t("nav.close")}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <form class="modal-body" onsubmit={handleSubmit}>
        <div class="field-group">
          <label class="field-label" for="hex-new-filename">{t("hex.newFile.fileName")}</label>
          <input id="hex-new-filename" type="text" class="input mono" bind:value={fileName} />
        </div>

        <div class="field-group">
          <span class="field-label">{t("hex.newFile.source")}</span>
          <div class="segmented">
            <button type="button" class:active={initMode === "zeros"} onclick={() => (initMode = "zeros")}>
              {t("hex.newFile.modeBlank")}
            </button>
            <button type="button" class:active={initMode === "hex"} onclick={() => (initMode = "hex")}>
              Hex
            </button>
            <button type="button" class:active={initMode === "text"} onclick={() => (initMode = "text")}>
              UTF-8
            </button>
            <button type="button" class:active={initMode === "base64"} onclick={() => (initMode = "base64")}>
              Base64
            </button>
          </div>
        </div>

        {#if initMode === "zeros"}
          <div class="two-col">
            <div class="field-group">
              <label class="field-label" for="hex-new-size">{t("hex.newFile.sizeBytes")}</label>
              <input
                id="hex-new-size"
                type="number"
                class="input mono"
                min="0"
                max="67108864"
                bind:value={byteSize}
              />
            </div>
            <div class="field-group">
              <label class="field-label" for="hex-new-fill">{t("hex.newFile.fillByte")}</label>
              <input id="hex-new-fill" type="text" class="input mono" maxlength="2" bind:value={fillHex} />
            </div>
          </div>
          <div class="quick-sizes">
            {#each [0, 64, 256, 1024, 4096, 65536] as sz}
              <button type="button" class="btn btn-sm" onclick={() => (byteSize = sz)}>
                {sz === 0 ? "0 B" : sz < 1024 ? `${sz} B` : `${sz / 1024} KB`}
              </button>
            {/each}
          </div>
        {:else}
          <div class="field-group">
            <label class="field-label" for="hex-new-content">
              {initMode === "hex"
                ? t("hex.newFile.hexContent")
                : initMode === "text"
                  ? t("hex.newFile.textContent")
                  : t("hex.newFile.base64Content")}
            </label>
            <textarea
              id="hex-new-content"
              class="textarea mono"
              rows="5"
              bind:value={rawInput}
              placeholder={initMode === "hex"
                ? "48 65 6C 6C 6F 20 57 6F 72 6C 64"
                : initMode === "text"
                  ? "Hello World"
                  : "SGVsbG8gV29ybGQ="}
            ></textarea>
          </div>
        {/if}

        {#if error}
          <div class="alert alert-error">{error}</div>
        {/if}

        <div class="modal-footer">
          <button type="button" class="btn" onclick={onClose}>{t("common.cancel")}</button>
          <button type="submit" class="btn btn-primary">{t("hex.newFile.create")}</button>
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
    max-width: 460px;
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
    gap: 14px;
    padding: 16px;
  }

  .two-col {
    display: grid;
    grid-template-columns: 1fr 120px;
    gap: 10px;
  }

  .quick-sizes {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .modal-body .textarea {
    min-height: 110px;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding-top: 4px;
  }
</style>

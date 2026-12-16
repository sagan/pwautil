<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import type { CryptConfigState } from "./CryptConfigCard.svelte";
  import { decryptFileName, encryptFileName, type RcloneCryptKeys } from "./crypt";

  interface Props {
    config: CryptConfigState;
    getKeys: () => Promise<RcloneCryptKeys>;
  }

  let { config, getKeys }: Props = $props();

  let operation = $state<"encrypt" | "decrypt">("encrypt");
  let inputText = $state("");
  let outputText = $state("");
  let error = $state("");
  let busy = $state(false);

  async function run() {
    error = "";
    outputText = "";
    if (!inputText.trim()) {
      error = t("rclone.err.emptyInput");
      return;
    }

    busy = true;
    try {
      const keys = await getKeys();
      const opts = {
        mode: config.filenameEncryption,
        encoding: config.filenameEncoding,
        directoryNameEncryption: config.directoryNameEncryption,
        suffix: config.suffix,
      };

      const lines = inputText.split(/\r?\n/);
      const results: string[] = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) {
          results.push("");
          continue;
        }
        try {
          const out =
            operation === "encrypt"
              ? encryptFileName(line, keys, opts)
              : decryptFileName(line, keys, opts);
          results.push(out);
        } catch (e) {
          throw new Error(
            t("rclone.err.lineError", {
              line: String(i + 1),
              msg: e instanceof Error ? e.message : String(e),
            }),
          );
        }
      }
      outputText = results.join("\n");

      historyStore.recordDebounced("rclone-crypto", {
        summary: `rclone crypt filename ${operation} (${config.filenameEncryption}/${config.filenameEncoding})`,
        inputPreview: inputText.slice(0, 80),
        outputPreview: outputText.slice(0, 80),
        params: { tab: "filename" },
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function swap() {
    if (!outputText) return;
    inputText = outputText;
    outputText = "";
    error = "";
    operation = operation === "encrypt" ? "decrypt" : "encrypt";
  }

  function clear() {
    inputText = "";
    outputText = "";
    error = "";
  }
</script>

<div class="toolbar">
  <div class="segmented">
    <button
      type="button"
      class:active={operation === "encrypt"}
      onclick={() => {
        operation = "encrypt";
        error = "";
      }}
    >
      <Icon name="lock" size={14} />
      <span>{t("rclone.common.encrypt")}</span>
    </button>
    <button
      type="button"
      class:active={operation === "decrypt"}
      onclick={() => {
        operation = "decrypt";
        error = "";
      }}
    >
      <Icon name="unlock" size={14} />
      <span>{t("rclone.common.decrypt")}</span>
    </button>
  </div>

  <div class="toolbar-spacer"></div>

  <button type="button" class="btn btn-primary" onclick={run} disabled={busy}>
    <Icon name={operation === "encrypt" ? "lock" : "unlock"} size={15} />
    <span>{busy ? t("rclone.common.processing") : operation === "encrypt" ? t("rclone.fn.btnEncrypt") : t("rclone.fn.btnDecrypt")}</span>
  </button>
  <button type="button" class="btn" onclick={swap} disabled={!outputText} title={t("rclone.common.swap")}>
    <Icon name="arrow-left-right" size={15} />
    <span>{t("rclone.common.swap")}</span>
  </button>
  <button type="button" class="btn btn-ghost" onclick={clear}>
    <Icon name="trash" size={15} />
    <span>{t("rclone.common.clear")}</span>
  </button>
</div>

{#if error}
  <div class="alert-error">{error}</div>
{/if}

<div class="split-grid">
  <div class="field-group">
    <div class="field-header">
      <label class="field-label" for="fn-in">
        {operation === "encrypt" ? t("rclone.fn.plainLabel") : t("rclone.fn.encLabel")}
      </label>
      <span class="meta-hint">{t("rclone.fn.multiLineHint")}</span>
    </div>
    <textarea
      id="fn-in"
      class="textarea mono"
      bind:value={inputText}
      placeholder={operation === "encrypt" ? t("rclone.fn.plainPh") : t("rclone.fn.encPh")}
      spellcheck="false"
    ></textarea>
  </div>

  <div class="field-group">
    <div class="field-header">
      <label class="field-label" for="fn-out">
        {operation === "encrypt" ? t("rclone.fn.encLabel") : t("rclone.fn.plainLabel")}
      </label>
      <CopyButton text={outputText} />
    </div>
    <textarea
      id="fn-out"
      class="textarea mono"
      value={outputText}
      readonly
      placeholder={t("rclone.common.outputPh")}
      spellcheck="false"
    ></textarea>
  </div>
</div>

<style>
  .toolbar .segmented button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .meta-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .alert-error {
    margin-bottom: 12px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
  }
</style>

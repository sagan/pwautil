<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { rcloneObscure, rcloneReveal } from "./obscure";

  let mode = $state<"obscure" | "reveal">("obscure");
  let batchMode = $state(false);
  let inputText = $state("");
  let outputText = $state("");
  let error = $state("");
  let busy = $state(false);

  async function run() {
    error = "";
    outputText = "";
    if (!inputText && mode === "reveal") {
      error = t("rclone.err.emptyInput");
      return;
    }
    busy = true;
    try {
      if (batchMode) {
        const lines = inputText.split(/\r?\n/);
        const results: string[] = [];
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.trim() === "") {
            results.push("");
            continue;
          }
          try {
            const out = mode === "obscure" ? await rcloneObscure(line) : await rcloneReveal(line);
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
      } else {
        outputText = mode === "obscure" ? await rcloneObscure(inputText) : await rcloneReveal(inputText);
      }

      historyStore.recordDebounced("rclone-crypto", {
        summary: `rclone ${mode === "obscure" ? "obscure" : "deobscure"}${batchMode ? " (batch)" : ""}`,
        inputPreview: mode === "reveal" ? inputText.slice(0, 80) : `(${inputText.length} chars)`,
        outputPreview: mode === "obscure" ? outputText.slice(0, 80) : `(${outputText.length} chars)`,
        params: { tab: "obscure" },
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
    mode = mode === "obscure" ? "reveal" : "obscure";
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
      class:active={mode === "obscure"}
      onclick={() => {
        mode = "obscure";
        error = "";
      }}
    >
      <Icon name="lock" size={14} />
      <span>{t("rclone.obscure.modeObscure")}</span>
    </button>
    <button
      type="button"
      class:active={mode === "reveal"}
      onclick={() => {
        mode = "reveal";
        error = "";
      }}
    >
      <Icon name="unlock" size={14} />
      <span>{t("rclone.obscure.modeReveal")}</span>
    </button>
  </div>

  <label class="checkbox-label">
    <input type="checkbox" bind:checked={batchMode} />
    <span>{t("rclone.obscure.batch")}</span>
  </label>

  <div class="toolbar-spacer"></div>

  <button type="button" class="btn btn-primary" onclick={run} disabled={busy}>
    <Icon name={mode === "obscure" ? "lock" : "unlock"} size={15} />
    <span>{mode === "obscure" ? t("rclone.obscure.btnObscure") : t("rclone.obscure.btnReveal")}</span>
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
      <label class="field-label" for="obscure-in">
        {mode === "obscure" ? t("rclone.obscure.plainLabel") : t("rclone.obscure.obscuredLabel")}
      </label>
      <span class="meta-hint">{inputText.length} {t("rclone.common.chars")}</span>
    </div>
    <textarea
      id="obscure-in"
      class="textarea mono"
      bind:value={inputText}
      placeholder={mode === "obscure" ? t("rclone.obscure.plainPh") : t("rclone.obscure.obscuredPh")}
      spellcheck="false"
    ></textarea>
  </div>

  <div class="field-group">
    <div class="field-header">
      <label class="field-label" for="obscure-out">
        {mode === "obscure" ? t("rclone.obscure.obscuredLabel") : t("rclone.obscure.plainLabel")}
      </label>
      <CopyButton text={outputText} />
    </div>
    <textarea
      id="obscure-out"
      class="textarea mono"
      value={outputText}
      readonly
      placeholder={t("rclone.common.outputPh")}
      spellcheck="false"
    ></textarea>
  </div>
</div>

<div class="info-note">
  <Icon name="info" size={15} />
  <span>{t("rclone.obscure.note")}</span>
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

  .info-note {
    margin-top: 14px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-secondary);
    font-size: 12.5px;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    line-height: 1.5;
  }
</style>

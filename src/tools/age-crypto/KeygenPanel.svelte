<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadBytes } from "../cryptography/bytes";
  import { generateAgeKeyPair, type GeneratedKeyPair } from "./age-engine";

  interface Props {
    onUseRecipient?: (pubKey: string) => void;
    onUseIdentity?: (secretKey: string) => void;
  }

  let { onUseRecipient, onUseIdentity }: Props = $props();

  let keyKind = $state<"pq" | "x25519">("pq");
  let generated = $state<GeneratedKeyPair | null>(null);
  let busy = $state(false);
  let error = $state("");

  async function runGenerate() {
    error = "";
    busy = true;
    try {
      generated = await generateAgeKeyPair(keyKind);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function downloadKeyFile() {
    if (!generated) return;
    const bytes = new TextEncoder().encode(generated.keyFileText);
    const filename = generated.kind === "pq" ? "age-pq-key.txt" : "age-key.txt";
    downloadBytes(new Uint8Array(bytes), filename, "text/plain;charset=utf-8");
  }
</script>

<div class="toolbar">
  <div class="segmented">
    <button
      type="button"
      class:active={keyKind === "pq"}
      onclick={() => (keyKind = "pq")}
    >
      <Icon name="shield" size={14} />
      <span>{t("age.keygen.typePq")}</span>
    </button>
    <button
      type="button"
      class:active={keyKind === "x25519"}
      onclick={() => (keyKind = "x25519")}
    >
      <Icon name="key" size={14} />
      <span>{t("age.keygen.typeX25519")}</span>
    </button>
  </div>

  <div class="toolbar-spacer"></div>

  <button type="button" class="btn btn-primary" onclick={runGenerate} disabled={busy}>
    <Icon name="sparkles" size={15} />
    <span>{busy ? t("age.common.processing") : t("age.keygen.btnGenerate")}</span>
  </button>
</div>

<p class="hint-note">
  {keyKind === "pq" ? t("age.keygen.pqDesc") : t("age.keygen.x25519Desc")}
</p>

{#if error}
  <div class="alert-error">{error}</div>
{/if}

{#if generated}
  <div class="result-card">
    <div class="field-group">
      <div class="field-header">
        <span class="field-label">{t("age.keygen.publicKey")}</span>
        <div class="field-actions">
          <CopyButton text={generated.publicKey} />
          {#if onUseRecipient}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => onUseRecipient?.(generated!.publicKey)}
            >
              <Icon name="lock" size={13} />
              <span>{t("age.common.useForEncrypt")}</span>
            </button>
          {/if}
        </div>
      </div>
      <textarea
        class="textarea mono key-out"
        value={generated.publicKey}
        readonly
        rows={generated.kind === "pq" ? 5 : 2}
      ></textarea>
    </div>

    <div class="field-group">
      <div class="field-header">
        <span class="field-label">{t("age.keygen.secretKey")}</span>
        <div class="field-actions">
          <CopyButton text={generated.secretKey} />
          {#if onUseIdentity}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => onUseIdentity?.(generated!.secretKey)}
            >
              <Icon name="unlock" size={13} />
              <span>{t("age.common.useForDecrypt")}</span>
            </button>
          {/if}
        </div>
      </div>
      <textarea class="textarea mono key-out" value={generated.secretKey} readonly rows={2}></textarea>
    </div>

    <div class="field-group">
      <div class="field-header">
        <span class="field-label">{t("age.keygen.keyFileLabel")}</span>
        <div class="field-actions">
          <CopyButton text={generated.keyFileText} />
          <button type="button" class="btn btn-sm btn-primary" onclick={downloadKeyFile}>
            <Icon name="download" size={13} />
            <span>{t("age.keygen.downloadKeyFile")}</span>
          </button>
        </div>
      </div>
      <textarea
        class="textarea mono key-out"
        value={generated.keyFileText}
        readonly
        rows={generated.kind === "pq" ? 8 : 4}
      ></textarea>
    </div>
  </div>
{/if}

<style>
  .toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 10px;
  }

  .toolbar-spacer {
    flex: 1;
  }

  .hint-note {
    margin: 0 0 14px;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.5;
  }

  .result-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 10px);
    background: var(--bg-subtle);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .field-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .field-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .field-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .key-out {
    min-height: 48px;
    font-size: 12px;
    word-break: break-all;
  }
</style>

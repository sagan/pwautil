<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadBytes } from "../cryptography/bytes";
  import {
    SshPassphraseRequiredError,
    derivePublicKeys,
    hasEncryptedSshKey,
    type DerivedPublicKey,
    type RecipientKind,
  } from "./age-engine";

  interface Props {
    onUseRecipient?: (pubKey: string) => void;
  }

  let { onUseRecipient }: Props = $props();

  let privateKeysText = $state("");
  let sshPassphrase = $state("");
  let showSshPassphrase = $state(false);
  let keyFileEl = $state<HTMLInputElement | null>(null);

  let derivedKeys = $state<DerivedPublicKey[]>([]);
  let busy = $state(false);
  let error = $state("");

  const needsSshPassphrase = $derived.by(() => hasEncryptedSshKey(privateKeysText));
  const allPublicKeysText = $derived.by(() => derivedKeys.map((d) => d.publicKey).join("\n"));

  function kindBadgeLabel(kind: RecipientKind, bits?: number): string {
    switch (kind) {
      case "age-pq":
        return "PQ · ML-KEM-768+X25519";
      case "age-x25519":
        return "age X25519";
      case "ssh-ed25519":
        return "SSH Ed25519";
      case "ssh-rsa":
        return bits ? `SSH RSA (${bits}b)` : "SSH RSA";
    }
  }

  async function handleKeyFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      const content = await f.text();
      privateKeysText = privateKeysText.trim()
        ? `${privateKeysText.trimEnd()}\n${content.trim()}`
        : content.trim();
      error = "";
    }
    input.value = "";
  }

  async function runDerive() {
    error = "";
    derivedKeys = [];
    if (!privateKeysText.trim()) {
      error = t("age.err.noIdentities");
      return;
    }

    busy = true;
    await new Promise((r) => setTimeout(r, 10));
    try {
      derivedKeys = await derivePublicKeys(privateKeysText, sshPassphrase || undefined);
    } catch (e) {
      if (e instanceof SshPassphraseRequiredError) {
        error = t("age.err.sshPassphraseRequired");
      } else {
        error = e instanceof Error ? e.message : String(e);
      }
    } finally {
      busy = false;
    }
  }

  function downloadRecipients() {
    if (!allPublicKeysText) return;
    const bytes = new TextEncoder().encode(allPublicKeysText + "\n");
    downloadBytes(new Uint8Array(bytes), "recipients.txt", "text/plain;charset=utf-8");
  }

  function clear() {
    privateKeysText = "";
    sshPassphrase = "";
    derivedKeys = [];
    error = "";
  }
</script>

<div class="field-group">
  <div class="field-header">
    <label class="field-label" for="age-derive-in">{t("age.derive.inputLabel")}</label>
    <div class="field-actions">
      <input bind:this={keyFileEl} type="file" class="sr-only" onchange={handleKeyFile} />
      <button type="button" class="btn btn-sm" onclick={() => keyFileEl?.click()}>
        <Icon name="upload" size={13} />
        <span>{t("age.dec.importKeyFile")}</span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={clear}>
        <Icon name="trash" size={13} />
        <span>{t("age.common.clear")}</span>
      </button>
    </div>
  </div>
  <textarea
    id="age-derive-in"
    class="textarea mono key-textarea"
    bind:value={privateKeysText}
    placeholder={t("age.derive.inputPh")}
    spellcheck="false"
  ></textarea>
</div>

{#if needsSshPassphrase}
  <div class="field-group ssh-pw-row">
    <label class="field-label" for="age-derive-ssh-pw">{t("age.dec.sshPassphraseLabel")}</label>
    <div class="pw-row">
      <input
        id="age-derive-ssh-pw"
        class="input mono"
        type={showSshPassphrase ? "text" : "password"}
        bind:value={sshPassphrase}
        placeholder={t("age.dec.sshPassphrasePh")}
        autocomplete="off"
      />
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => (showSshPassphrase = !showSshPassphrase)}
      >
        <Icon name={showSshPassphrase ? "eye-off" : "eye"} size={14} />
      </button>
    </div>
  </div>
{/if}

<div class="action-bar">
  <button type="button" class="btn btn-primary" onclick={runDerive} disabled={busy}>
    <Icon name="arrow-right" size={15} />
    <span>{busy ? t("age.common.processing") : t("age.derive.btnDerive")}</span>
  </button>
  <span class="hint-inline">{t("age.derive.note")}</span>
</div>

{#if error}
  <div class="alert-error">{error}</div>
{/if}

{#if derivedKeys.length > 0}
  <div class="result-card">
    <div class="result-head">
      <span class="result-title">
        <Icon name="check" size={15} />
        <span>{t("age.derive.resultTitle", { count: derivedKeys.length })}</span>
      </span>
      <div class="result-actions">
        <CopyButton text={allPublicKeysText} label={t("age.derive.copyAll")} />
        <button type="button" class="btn btn-sm" onclick={downloadRecipients}>
          <Icon name="download" size={13} />
          <span>recipients.txt</span>
        </button>
      </div>
    </div>

    <div class="derived-list">
      {#each derivedKeys as item, i (i)}
        <div class="derived-item">
          <div class="derived-meta">
            <span class="badge" class:badge-pq={item.isPostQuantum}>
              {kindBadgeLabel(item.kind, item.bits)}
            </span>
            {#if item.tag}
              <span class="badge mono">tag: {item.tag}</span>
            {/if}
            <div class="spacer"></div>
            <CopyButton text={item.publicKey} />
            {#if onUseRecipient}
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => onUseRecipient?.(item.publicKey)}
              >
                <Icon name="lock" size={13} />
                <span>{t("age.common.useForEncrypt")}</span>
              </button>
            {/if}
          </div>
          <textarea class="textarea mono pub-out" value={item.publicKey} readonly rows={item.isPostQuantum ? 5 : 2}></textarea>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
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

  .key-textarea {
    min-height: 140px;
    font-size: 12px;
  }

  .ssh-pw-row {
    margin-top: 12px;
  }

  .pw-row {
    display: flex;
    gap: 6px;
  }

  .pw-row .input {
    flex: 1;
    min-width: 0;
  }

  .action-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    margin-top: 12px;
    margin-bottom: 14px;
  }

  .hint-inline {
    font-size: 12px;
    color: var(--text-muted);
  }

  .result-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 10px);
    background: var(--bg-subtle);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .result-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .result-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--success, #16a34a);
  }

  .result-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .derived-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .derived-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
  }

  .derived-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .spacer {
    flex: 1;
  }

  .badge-pq {
    color: var(--accent);
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-surface));
  }

  .pub-out {
    min-height: 52px;
    font-size: 12px;
    word-break: break-all;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
</style>

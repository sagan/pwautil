<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    derivePublicKeysFromText,
    generateKeyPair,
    generatePresharedKey,
  } from "./wg-crypto";

  let privateInput = $state("");
  let genPair = $state<{ privateKey: string; publicKey: string }>(generateKeyPair());
  let genPsk = $state<string>(generatePresharedKey());
  let keyFileEl = $state<HTMLInputElement | null>(null);

  const derivedResults = $derived.by(() => {
    if (!privateInput.trim()) return [];
    return derivePublicKeysFromText(privateInput);
  });

  const validDerived = $derived.by(() => derivedResults.filter((r) => Boolean(r.publicKey)));
  const allPublicKeys = $derived.by(() => validDerived.map((r) => r.publicKey).join("\n"));

  function regeneratePair() {
    genPair = generateKeyPair();
  }

  function regeneratePsk() {
    genPsk = generatePresharedKey();
  }

  function useGeneratedInDerive() {
    privateInput = genPair.privateKey;
  }

  async function handleFileUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      const content = await f.text();
      privateInput = content.trim();
    }
    input.value = "";
  }
</script>

<div class="key-sections">
  <!-- Derive Public Key from Private Key -->
  <section class="section-card">
    <div class="section-head">
      <div>
        <h3 class="section-title">
          <Icon name="arrow-right" size={16} />
          <span>{t("wg.keys.deriveTitle")}</span>
        </h3>
        <p class="section-desc">{t("wg.keys.deriveDesc")}</p>
      </div>
      <div class="section-actions">
        <input
          bind:this={keyFileEl}
          type="file"
          accept=".conf,.key,.txt"
          class="sr-only"
          onchange={handleFileUpload}
        />
        <button type="button" class="btn btn-sm" onclick={() => keyFileEl?.click()}>
          <Icon name="upload" size={13} />
          <span>{t("wg.common.importFile")}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => (privateInput = "")}
          disabled={!privateInput}
        >
          <Icon name="trash" size={13} />
          <span>{t("common.clear")}</span>
        </button>
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="wg-priv-input">{t("wg.keys.privateInputLabel")}</label>
      <textarea
        id="wg-priv-input"
        class="textarea mono derive-textarea"
        bind:value={privateInput}
        placeholder={t("wg.keys.privateInputPh")}
        spellcheck="false"
      ></textarea>
    </div>

    {#if derivedResults.length > 0}
      <div class="derived-box">
        <div class="derived-head">
          <span class="derived-summary">
            <Icon name="key" size={14} />
            <span>{t("wg.keys.derivedCount", { valid: validDerived.length, total: derivedResults.length })}</span>
          </span>
          {#if validDerived.length > 1}
            <CopyButton text={allPublicKeys} label={t("wg.keys.copyAllPub")} />
          {/if}
        </div>

        <div class="derived-list">
          {#each derivedResults as item, idx (idx)}
            <div class="derived-row" class:is-error={Boolean(item.error)}>
              <div class="derived-meta">
                <span class="badge">#{item.lineNumber}</span>
                {#if item.label}
                  <span class="badge badge-primary">{item.label}</span>
                {/if}
                <span class="mono key-preview" title={item.privateKey}>
                  {t("wg.keys.privShort")}: {item.privateKey}
                </span>
              </div>
              {#if item.publicKey}
                <div class="derived-pub-row">
                  <code class="mono pub-value">{item.publicKey}</code>
                  <CopyButton text={item.publicKey} />
                </div>
              {:else}
                <div class="derived-err">
                  <Icon name="alert-triangle" size={14} />
                  <span>{item.error}</span>
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </section>

  <!-- Quick Keypair & PSK Generator -->
  <section class="section-card">
    <div class="section-head">
      <div>
        <h3 class="section-title">
          <Icon name="sparkles" size={16} />
          <span>{t("wg.keys.genTitle")}</span>
        </h3>
        <p class="section-desc">{t("wg.keys.genDesc")}</p>
      </div>
      <div class="section-actions">
        <button type="button" class="btn btn-sm btn-primary" onclick={regeneratePair}>
          <Icon name="refresh" size={13} />
          <span>{t("wg.keys.regenPair")}</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={useGeneratedInDerive}>
          <Icon name="arrow-up" size={13} />
          <span>{t("wg.keys.testInDerive")}</span>
        </button>
      </div>
    </div>

    <div class="kv-rows">
      <div class="kv-item">
        <span class="field-label">PrivateKey (wg genkey)</span>
        <div class="key-line">
          <input class="input mono" type="text" readonly value={genPair.privateKey} />
          <CopyButton text={genPair.privateKey} />
        </div>
      </div>

      <div class="kv-item">
        <span class="field-label">PublicKey (wg pubkey)</span>
        <div class="key-line">
          <input class="input mono" type="text" readonly value={genPair.publicKey} />
          <CopyButton text={genPair.publicKey} />
        </div>
      </div>

      <div class="kv-item">
        <div class="field-header">
          <span class="field-label">PresharedKey (wg genpsk)</span>
          <button type="button" class="btn btn-sm btn-ghost" onclick={regeneratePsk}>
            <Icon name="refresh" size={13} />
            <span>{t("wg.keys.regenPsk")}</span>
          </button>
        </div>
        <div class="key-line">
          <input class="input mono" type="text" readonly value={genPsk} />
          <CopyButton text={genPsk} />
        </div>
      </div>
    </div>
  </section>
</div>

<style>
  .key-sections {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .section-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .section-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .section-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .section-desc {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .section-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .derive-textarea {
    min-height: 110px;
  }

  .derived-box {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    overflow: hidden;
  }

  .derived-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .derived-summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .derived-list {
    display: flex;
    flex-direction: column;
  }

  .derived-row {
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .derived-row:last-child {
    border-bottom: none;
  }

  .derived-row.is-error {
    background: var(--danger-soft);
  }

  .derived-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .key-preview {
    font-size: 11px;
    color: var(--text-muted);
    word-break: break-all;
  }

  .derived-pub-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .pub-value {
    font-size: 13px;
    font-weight: 600;
    color: var(--primary);
    word-break: break-all;
  }

  .derived-err {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--danger);
  }

  .kv-rows {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .kv-item {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .key-line {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
  }
</style>

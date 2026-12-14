<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import BinaryInput, { type FileValue } from "./BinaryInput.svelte";
  import {
    generateAsymmetricKeyPair,
    parsePrivateKey,
    parsePublicKey,
    signData,
    verifySignature,
    type AsymmetricAlgorithm,
    type GeneratedKeyPair,
    type HashAlgorithm,
    type PublicKeyFormat,
    type RsaKeySize,
    type RsaSignScheme,
  } from "./asymmetric";
  import {
    decodeData,
    downloadBytes,
    downloadText,
    encodeData,
    formatByteSize,
    type BinaryOutputFormat,
    type InputFormat,
  } from "./bytes";

  let subTab = $state<"keygen" | "sign" | "verify">("keygen");

  // --- Keygen state ---
  let genAlgorithm = $state<AsymmetricAlgorithm>("RSA");
  let genRsaSize = $state<RsaKeySize>(2048);
  let genBusy = $state(false);
  let genError = $state("");
  let generated = $state<GeneratedKeyPair | null>(null);
  let genPubViewFormat = $state<PublicKeyFormat>("PEM");

  let displayedGeneratedPub = $derived.by(() => {
    if (!generated) return "";
    if (genPubViewFormat === "SSH") return generated.publicKeySsh;
    if (genPubViewFormat === "PGP") return generated.publicKeyPgp;
    return generated.publicKeyPem;
  });

  // --- Sign state ---
  let signPrivateKey = $state("");
  let signRsaScheme = $state<RsaSignScheme>("RSASSA-PKCS1-v1_5");
  let signHash = $state<HashAlgorithm>("SHA-256");
  let signMsgFormat = $state<InputFormat>("text");
  let signMsgText = $state("");
  let signMsgFile = $state<FileValue | null>(null);
  let signOutFormat = $state<BinaryOutputFormat>("base64");
  let signResultBytes = $state<Uint8Array<ArrayBuffer> | null>(null);
  let signError = $state("");
  let signBusy = $state(false);
  let privKeyFileEl = $state<HTMLInputElement | null>(null);

  let detectedPrivKey = $derived.by(() => {
    if (!signPrivateKey.trim()) return null;
    try {
      return { ok: true as const, info: parsePrivateKey(signPrivateKey) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });

  let signResultText = $derived(signResultBytes ? encodeData(signResultBytes, signOutFormat) : "");

  // --- Verify state ---
  let verifyPublicKey = $state("");
  let verifyRsaScheme = $state<RsaSignScheme>("RSASSA-PKCS1-v1_5");
  let verifyHash = $state<HashAlgorithm>("SHA-256");
  let verifyMsgFormat = $state<InputFormat>("text");
  let verifyMsgText = $state("");
  let verifyMsgFile = $state<FileValue | null>(null);
  let verifySigFormat = $state<InputFormat>("base64");
  let verifySigText = $state("");
  let verifySigFile = $state<FileValue | null>(null);
  let verifyResult = $state<{ valid: boolean; detail: string } | null>(null);
  let verifyError = $state("");
  let verifyBusy = $state(false);
  let pubKeyFileEl = $state<HTMLInputElement | null>(null);

  let detectedPubKey = $derived.by(() => {
    if (!verifyPublicKey.trim()) return null;
    try {
      return { ok: true as const, info: parsePublicKey(verifyPublicKey) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });

  function resolveBytes(fmt: InputFormat, text: string, file: FileValue | null): Uint8Array<ArrayBuffer> {
    if (fmt === "file") {
      if (!file) throw new Error(t("crypto.err.noFile"));
      return file.bytes;
    }
    return decodeData(text, fmt);
  }

  async function handleGenerate() {
    genBusy = true;
    genError = "";
    try {
      generated = await generateAsymmetricKeyPair(genAlgorithm, genRsaSize);
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.asym.keygen")} (${generated.detail})`,
        inputPreview: generated.detail,
        outputPreview: generated.publicKeySsh.slice(0, 120),
        params: { tab: "asymmetric" },
      });
    } catch (e) {
      genError = e instanceof Error ? e.message : String(e);
    } finally {
      genBusy = false;
    }
  }

  function sendPrivToSign() {
    if (!generated) return;
    signPrivateKey = generated.privateKeyPem;
    subTab = "sign";
  }

  function sendPubToVerify() {
    if (!generated) return;
    verifyPublicKey = displayedGeneratedPub;
    subTab = "verify";
  }

  async function handleSign() {
    signBusy = true;
    signError = "";
    signResultBytes = null;
    try {
      const msg = resolveBytes(signMsgFormat, signMsgText, signMsgFile);
      const { signature, keyInfo } = await signData(signPrivateKey, msg, {
        rsaScheme: signRsaScheme,
        hash: signHash,
      });
      signResultBytes = signature;
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.asym.sign")} (${keyInfo.algorithm})`,
        inputPreview:
          signMsgFormat === "file" && signMsgFile
            ? `${signMsgFile.name} (${formatByteSize(signMsgFile.size)})`
            : signMsgText.slice(0, 120),
        outputPreview: encodeData(signature, signOutFormat).slice(0, 120),
        params: { tab: "asymmetric" },
      });
    } catch (e) {
      signError = e instanceof Error ? e.message : String(e);
    } finally {
      signBusy = false;
    }
  }

  function sendSignToVerify() {
    if (!signResultBytes) return;
    if (generated) {
      verifyPublicKey = displayedGeneratedPub;
    }
    verifyRsaScheme = signRsaScheme;
    verifyHash = signHash;
    verifyMsgFormat = signMsgFormat;
    verifyMsgText = signMsgText;
    verifyMsgFile = signMsgFile;
    verifySigFormat = signOutFormat;
    verifySigText = signResultText;
    verifySigFile = null;
    verifyResult = null;
    verifyError = "";
    subTab = "verify";
  }

  async function handleVerify() {
    verifyBusy = true;
    verifyError = "";
    verifyResult = null;
    try {
      const msg = resolveBytes(verifyMsgFormat, verifyMsgText, verifyMsgFile);
      const sig = resolveBytes(verifySigFormat, verifySigText, verifySigFile);
      const { valid, keyInfo } = await verifySignature(verifyPublicKey, msg, sig, {
        rsaScheme: verifyRsaScheme,
        hash: verifyHash,
      });
      verifyResult = { valid, detail: keyInfo.detail };
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.asym.verify")} (${keyInfo.detail}): ${valid ? t("common.valid") : t("common.invalid")}`,
        inputPreview: verifyPublicKey.trim().slice(0, 80),
        outputPreview: valid ? t("crypto.asym.sigValid") : t("crypto.asym.sigInvalid"),
        params: { tab: "asymmetric" },
      });
    } catch (e) {
      verifyError = e instanceof Error ? e.message : String(e);
    } finally {
      verifyBusy = false;
    }
  }

  async function loadTextFile(file: File | undefined, cb: (content: string) => void) {
    if (!file) return;
    const text = await file.text();
    cb(text);
  }

  function downloadGenPublic() {
    if (!generated) return;
    const ext = genPubViewFormat === "SSH" ? "pub" : genPubViewFormat === "PGP" ? "asc" : "pem";
    downloadText(displayedGeneratedPub, `${generated.algorithm.toLowerCase()}-public.${ext}`);
  }
</script>

<div class="crypto-section">
  <div class="toolbar">
    <div class="segmented">
      <button type="button" class:active={subTab === "keygen"} onclick={() => (subTab = "keygen")}>
        <Icon name="key" size={14} />
        <span>{t("crypto.asym.keygen")}</span>
      </button>
      <button type="button" class:active={subTab === "sign"} onclick={() => (subTab = "sign")}>
        <Icon name="pencil" size={14} />
        <span>{t("crypto.asym.sign")}</span>
      </button>
      <button type="button" class:active={subTab === "verify"} onclick={() => (subTab = "verify")}>
        <Icon name="shield" size={14} />
        <span>{t("crypto.asym.verify")}</span>
      </button>
    </div>
  </div>

  {#if subTab === "keygen"}
    <div class="toolbar">
      <div class="segmented">
        <button type="button" class:active={genAlgorithm === "RSA"} onclick={() => (genAlgorithm = "RSA")}>
          RSA
        </button>
        <button type="button" class:active={genAlgorithm === "Ed25519"} onclick={() => (genAlgorithm = "Ed25519")}>
          Ed25519
        </button>
      </div>

      {#if genAlgorithm === "RSA"}
        <label class="inline-opt">
          <span>{t("crypto.asym.keySize")}</span>
          <select class="select opt-select" bind:value={genRsaSize}>
            <option value={2048}>2048 bit</option>
            <option value={3072}>3072 bit</option>
            <option value={4096}>4096 bit</option>
          </select>
        </label>
      {/if}

      <button type="button" class="btn btn-primary" onclick={handleGenerate} disabled={genBusy}>
        <Icon name="sparkles" size={14} />
        <span>{genBusy ? t("crypto.asym.generating") : t("crypto.asym.generatePair")}</span>
      </button>
    </div>

    {#if genError}
      <div class="alert alert-error mono">{genError}</div>
    {/if}

    {#if generated}
      <div class="split-grid">
        <div class="field-group">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.privateKey")}</span>
              <span class="badge">PEM (PKCS#8)</span>
            </div>
            <div class="hdr-right">
              <CopyButton text={generated.privateKeyPem} />
              <button
                type="button"
                class="btn btn-sm"
                onclick={() =>
                  downloadText(generated!.privateKeyPem, `${generated!.algorithm.toLowerCase()}-private.pem`)}
              >
                <Icon name="download" size={13} />
              </button>
              <button type="button" class="btn btn-sm" onclick={sendPrivToSign}>
                {t("crypto.asym.useToSign")}
              </button>
            </div>
          </div>
          <textarea class="textarea mono key-area" readonly value={generated.privateKeyPem}></textarea>
        </div>

        <div class="field-group">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.publicKey")}</span>
              <div class="segmented mini-seg">
                {#each ["PEM", "SSH", "PGP"] as fmt (fmt)}
                  <button
                    type="button"
                    class:active={genPubViewFormat === fmt}
                    onclick={() => (genPubViewFormat = fmt as PublicKeyFormat)}
                  >
                    {fmt}
                  </button>
                {/each}
              </div>
            </div>
            <div class="hdr-right">
              <CopyButton text={displayedGeneratedPub} />
              <button type="button" class="btn btn-sm" onclick={downloadGenPublic}>
                <Icon name="download" size={13} />
              </button>
              <button type="button" class="btn btn-sm" onclick={sendPubToVerify}>
                {t("crypto.asym.useToVerify")}
              </button>
            </div>
          </div>
          <textarea class="textarea mono key-area" readonly value={displayedGeneratedPub}></textarea>
        </div>
      </div>
    {/if}
  {:else if subTab === "sign"}
    <div class="inputs-stack">
      <div class="field-group">
        <div class="field-header">
          <div class="hdr-left">
            <span class="field-label">{t("crypto.asym.privateKey")}</span>
            {#if detectedPrivKey?.ok}
              <span class="badge badge-primary">{detectedPrivKey.info.detail}</span>
            {:else if detectedPrivKey && !detectedPrivKey.ok}
              <span class="badge badge-danger">{t("common.invalid")}</span>
            {:else}
              <span class="key-hint">{t("crypto.asym.privKeyHint")}</span>
            {/if}
          </div>
          <div class="hdr-right">
            <input
              bind:this={privKeyFileEl}
              type="file"
              class="sr-only"
              onchange={(e) =>
                loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => (signPrivateKey = txt))}
            />
            <button type="button" class="btn btn-sm" onclick={() => privKeyFileEl?.click()}>
              <Icon name="upload" size={13} />
              <span>{t("crypto.loadKeyFile")}</span>
            </button>
            {#if signPrivateKey}
              <button type="button" class="btn btn-sm" onclick={() => (signPrivateKey = "")}>
                {t("common.clear")}
              </button>
            {/if}
          </div>
        </div>
        <textarea
          class="textarea mono"
          rows="5"
          style="min-height: 115px"
          placeholder="-----BEGIN PRIVATE KEY-----&#10;..."
          bind:value={signPrivateKey}></textarea>
        {#if detectedPrivKey && !detectedPrivKey.ok}
          <div class="inline-err mono">{detectedPrivKey.error}</div>
        {/if}
      </div>

      {#if !detectedPrivKey?.ok || detectedPrivKey.info.algorithm === "RSA"}
        <div class="toolbar" style="margin-bottom: 0">
          <label class="inline-opt">
            <span>{t("crypto.asym.rsaScheme")}</span>
            <select class="select opt-select" bind:value={signRsaScheme}>
              <option value="RSASSA-PKCS1-v1_5">RSASSA-PKCS1-v1_5</option>
              <option value="RSA-PSS">RSA-PSS</option>
            </select>
          </label>
          <label class="inline-opt">
            <span>{t("crypto.asym.hash")}</span>
            <select class="select opt-select" bind:value={signHash}>
              <option value="SHA-256">SHA-256</option>
              <option value="SHA-384">SHA-384</option>
              <option value="SHA-512">SHA-512</option>
            </select>
          </label>
        </div>
      {/if}

      <BinaryInput
        label={t("crypto.asym.message")}
        bind:format={signMsgFormat}
        bind:textValue={signMsgText}
        bind:fileValue={signMsgFile}
        multiline={true}
        rows={4}
      />

      <div class="action-bar">
        <button type="button" class="btn btn-primary" onclick={handleSign} disabled={signBusy}>
          <Icon name="pencil" size={14} />
          <span>{t("crypto.asym.runSign")}</span>
        </button>
        {#if signResultBytes}
          <button type="button" class="btn" onclick={sendSignToVerify}>
            <Icon name="shield" size={14} />
            <span>{t("crypto.asym.sendToVerify")}</span>
          </button>
        {/if}
      </div>

      {#if signError}
        <div class="alert alert-error mono">{signError}</div>
      {/if}

      {#if signResultBytes}
        <div class="output-card">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.signature")}</span>
              <span class="badge badge-success">{signResultBytes.length} B</span>
            </div>
            <div class="hdr-right">
              <div class="segmented mini-seg">
                <button
                  type="button"
                  class:active={signOutFormat === "base64"}
                  onclick={() => (signOutFormat = "base64")}
                >
                  Base64
                </button>
                <button type="button" class:active={signOutFormat === "hex"} onclick={() => (signOutFormat = "hex")}>
                  Hex
                </button>
              </div>
              <CopyButton text={signResultText} />
              <button type="button" class="btn btn-sm" onclick={() => downloadBytes(signResultBytes!, "signature.sig")}>
                <Icon name="download" size={13} />
                <span>{t("crypto.downloadBin")}</span>
              </button>
            </div>
          </div>
          <textarea class="textarea mono" rows="3" style="min-height: 82px" readonly value={signResultText}></textarea>
        </div>
      {/if}
    </div>
  {:else}
    <div class="inputs-stack">
      <div class="field-group">
        <div class="field-header">
          <div class="hdr-left">
            <span class="field-label">{t("crypto.asym.publicKey")}</span>
            {#if detectedPubKey?.ok}
              <span class="badge badge-primary">{detectedPubKey.info.detail}</span>
            {:else if detectedPubKey && !detectedPubKey.ok}
              <span class="badge badge-danger">{t("common.invalid")}</span>
            {:else}
              <span class="key-hint">{t("crypto.asym.pubKeyHint")}</span>
            {/if}
          </div>
          <div class="hdr-right">
            <input
              bind:this={pubKeyFileEl}
              type="file"
              class="sr-only"
              onchange={(e) =>
                loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => (verifyPublicKey = txt))}
            />
            <button type="button" class="btn btn-sm" onclick={() => pubKeyFileEl?.click()}>
              <Icon name="upload" size={13} />
              <span>{t("crypto.loadKeyFile")}</span>
            </button>
            {#if verifyPublicKey}
              <button type="button" class="btn btn-sm" onclick={() => (verifyPublicKey = "")}>
                {t("common.clear")}
              </button>
            {/if}
          </div>
        </div>
        <textarea
          class="textarea mono"
          rows="5"
          style="min-height: 115px"
          placeholder="-----BEGIN PUBLIC KEY----- / ssh-rsa ... / ssh-ed25519 ... / -----BEGIN PGP PUBLIC KEY BLOCK-----"
          bind:value={verifyPublicKey}></textarea>
        {#if detectedPubKey && !detectedPubKey.ok}
          <div class="inline-err mono">{detectedPubKey.error}</div>
        {/if}
      </div>

      {#if !detectedPubKey?.ok || detectedPubKey.info.algorithm === "RSA"}
        <div class="toolbar" style="margin-bottom: 0">
          <label class="inline-opt">
            <span>{t("crypto.asym.rsaScheme")}</span>
            <select class="select opt-select" bind:value={verifyRsaScheme}>
              <option value="RSASSA-PKCS1-v1_5">RSASSA-PKCS1-v1_5</option>
              <option value="RSA-PSS">RSA-PSS</option>
            </select>
          </label>
          <label class="inline-opt">
            <span>{t("crypto.asym.hash")}</span>
            <select class="select opt-select" bind:value={verifyHash}>
              <option value="SHA-256">SHA-256</option>
              <option value="SHA-384">SHA-384</option>
              <option value="SHA-512">SHA-512</option>
            </select>
          </label>
        </div>
      {/if}

      <BinaryInput
        label={t("crypto.asym.message")}
        bind:format={verifyMsgFormat}
        bind:textValue={verifyMsgText}
        bind:fileValue={verifyMsgFile}
        multiline={true}
        rows={4}
      />

      <BinaryInput
        label={t("crypto.asym.signature")}
        bind:format={verifySigFormat}
        bind:textValue={verifySigText}
        bind:fileValue={verifySigFile}
        allowedFormats={["base64", "hex", "file"]}
        multiline={true}
        rows={3}
      />

      <div class="action-bar">
        <button type="button" class="btn btn-primary" onclick={handleVerify} disabled={verifyBusy}>
          <Icon name="shield" size={14} />
          <span>{t("crypto.asym.runVerify")}</span>
        </button>
      </div>

      {#if verifyError}
        <div class="alert alert-error mono">{verifyError}</div>
      {/if}

      {#if verifyResult}
        <div class="alert" class:alert-success={verifyResult.valid} class:alert-error={!verifyResult.valid}>
          <div class="verify-banner">
            <Icon name={verifyResult.valid ? "check" : "x"} size={18} />
            <strong>
              {verifyResult.valid ? t("crypto.asym.sigValid") : t("crypto.asym.sigInvalid")}
            </strong>
            <span class="badge">{verifyResult.detail}</span>
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .crypto-section {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .inputs-stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .hdr-left,
  .hdr-right {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .key-hint {
    font-size: 11px;
    color: var(--text-muted);
  }

  .key-area {
    min-height: 220px;
    font-size: 12px;
  }

  .mini-seg button {
    padding: 3px 8px;
    font-size: 12px;
  }

  .inline-opt {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .opt-select {
    width: auto;
    padding: 4px 8px;
    font-size: 12px;
  }

  .action-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .output-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .inline-err {
    font-size: 12px;
    color: var(--danger);
  }

  .verify-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>

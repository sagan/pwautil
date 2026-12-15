<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import BinaryInput, { type FileValue } from "./BinaryInput.svelte";
  import { chacha20Decrypt, chacha20Encrypt, type ChaCha20Mode } from "./chacha20";
  import { readQueryBool, readQueryEnum, syncCryptoUrl } from "./url-state";
  import {
    bytesToHex,
    decodeData,
    downloadBytes,
    encodeData,
    formatByteSize,
    randomBytes,
    type BinaryOutputFormat,
    type InputFormat,
    type TextDataFormat,
  } from "./bytes";

  const initSp = router.getQueryParams();
  let operation = $state<"encrypt" | "decrypt">(readQueryEnum(initSp, "op", ["encrypt", "decrypt"] as const, "encrypt"));
  let mode = $state<ChaCha20Mode>(
    readQueryEnum(initSp, "mode", ["ChaCha20-Poly1305", "XChaCha20-Poly1305"] as const, "ChaCha20-Poly1305"),
  );

  // Key input (32 bytes)
  let keyFormat = $state<InputFormat>("hex");
  let keyText = $state("");
  let keyFile = $state<FileValue | null>(null);

  // Nonce input (12 bytes for ChaCha20-Poly1305, 24 bytes for XChaCha20-Poly1305)
  let nonceFormat = $state<InputFormat>("hex");
  let nonceText = $state("");
  let nonceFile = $state<FileValue | null>(null);

  // Optional AAD
  let showAad = $state(readQueryBool(initSp, "aad", false));

  $effect(() => {
    syncCryptoUrl("chacha20", {
      op: operation !== "encrypt" ? operation : undefined,
      mode: mode !== "ChaCha20-Poly1305" ? mode : undefined,
      aad: showAad ? 1 : undefined,
    });
  });
  let aadFormat = $state<InputFormat>("text");
  let aadText = $state("");
  let aadFile = $state<FileValue | null>(null);

  // Data (Plaintext / Ciphertext)
  let dataFormat = $state<InputFormat>("text");
  let dataText = $state("");
  let dataFile = $state<FileValue | null>(null);

  // Output format
  let encryptOutputFormat = $state<BinaryOutputFormat>("base64");
  let decryptOutputFormat = $state<TextDataFormat>("text");

  // Output state
  let outputBytes = $state<Uint8Array<ArrayBuffer> | null>(null);
  let error = $state("");
  let busy = $state(false);

  let expectedNonceBytes = $derived(mode === "XChaCha20-Poly1305" ? 24 : 12);

  let nonceHint = $derived(
    mode === "XChaCha20-Poly1305" ? t("crypto.chacha.nonceHint24") : t("crypto.chacha.nonceHint12"),
  );

  let nonceGenSizes = $derived(
    mode === "XChaCha20-Poly1305" ? [{ label: "24 B", bytes: 24 }] : [{ label: "12 B", bytes: 12 }],
  );

  let outputText = $derived.by(() => {
    if (!outputBytes) return "";
    if (operation === "encrypt") {
      return encodeData(outputBytes, encryptOutputFormat);
    }
    return encodeData(outputBytes, decryptOutputFormat);
  });

  function resolveBytes(fmt: InputFormat, text: string, file: FileValue | null): Uint8Array<ArrayBuffer> {
    if (fmt === "file") {
      if (!file) throw new Error(t("crypto.err.noFile"));
      return file.bytes;
    }
    return decodeData(text, fmt);
  }

  function runChaCha20() {
    error = "";
    outputBytes = null;
    busy = true;
    try {
      const key = resolveBytes(keyFormat, keyText, keyFile);
      const nonce = resolveBytes(nonceFormat, nonceText, nonceFile);
      const data = resolveBytes(dataFormat, dataText, dataFile);
      const aad =
        showAad && (aadFormat === "file" ? !!aadFile : aadText.length > 0)
          ? resolveBytes(aadFormat, aadText, aadFile)
          : undefined;

      const opts = { mode, key, nonce, aad };
      const result = operation === "encrypt" ? chacha20Encrypt(data, opts) : chacha20Decrypt(data, opts);
      outputBytes = result;

      const preview =
        operation === "encrypt" ? encodeData(result, encryptOutputFormat) : encodeData(result, decryptOutputFormat);
      historyStore.recordDebounced("cryptography", {
        summary: `${mode} ${operation === "encrypt" ? t("crypto.aes.encrypt") : t("crypto.aes.decrypt")}`,
        inputPreview:
          dataFormat === "file" && dataFile ? `${dataFile.name} (${formatByteSize(dataFile.size)})` : dataText,
        outputPreview: preview.slice(0, 160),
        params: { tab: "chacha20" },
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function swapToOtherOperation() {
    if (!outputBytes) return;
    if (operation === "encrypt") {
      operation = "decrypt";
      dataFormat = encryptOutputFormat;
      dataFile = null;
      dataText = encodeData(outputBytes, encryptOutputFormat);
      outputBytes = null;
      error = "";
    } else {
      operation = "encrypt";
      dataFormat = decryptOutputFormat;
      dataFile = null;
      dataText = encodeData(outputBytes, decryptOutputFormat);
      outputBytes = null;
      error = "";
    }
  }

  function loadSample() {
    operation = "encrypt";
    keyFormat = "hex";
    keyFile = null;
    keyText = bytesToHex(randomBytes(32));
    nonceFormat = "hex";
    nonceFile = null;
    nonceText = bytesToHex(randomBytes(expectedNonceBytes));
    dataFormat = "text";
    dataFile = null;
    dataText = "Hello, PWAUtil ChaCha20-Poly1305! 密码学工具测试";
    showAad = false;
    aadText = "";
    aadFile = null;
    outputBytes = null;
    error = "";
    runChaCha20();
  }

  function clearAll() {
    keyText = "";
    keyFile = null;
    nonceText = "";
    nonceFile = null;
    aadText = "";
    aadFile = null;
    dataText = "";
    dataFile = null;
    outputBytes = null;
    error = "";
  }

  function downloadOutput() {
    if (!outputBytes) return;
    const ext = operation === "encrypt" ? "enc.bin" : "dec.bin";
    downloadBytes(outputBytes, `${mode.toLowerCase()}-${ext}`);
  }
</script>

<div class="crypto-section">
  <div class="toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={operation === "encrypt"}
        onclick={() => {
          operation = "encrypt";
          outputBytes = null;
          error = "";
        }}
      >
        <Icon name="lock" size={14} />
        <span>{t("crypto.aes.encrypt")}</span>
      </button>
      <button
        type="button"
        class:active={operation === "decrypt"}
        onclick={() => {
          operation = "decrypt";
          if (dataFormat === "text") dataFormat = "base64";
          outputBytes = null;
          error = "";
        }}
      >
        <Icon name="unlock" size={14} />
        <span>{t("crypto.aes.decrypt")}</span>
      </button>
    </div>

    <div class="segmented">
      {#each ["ChaCha20-Poly1305", "XChaCha20-Poly1305"] as m (m)}
        <button
          type="button"
          class:active={mode === m}
          onclick={() => {
            mode = m as ChaCha20Mode;
            outputBytes = null;
            error = "";
          }}
        >
          {m}
        </button>
      {/each}
    </div>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={showAad} />
      <span>AAD</span>
    </label>

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-sm" onclick={loadSample}>
      {t("common.sample")}
    </button>
    <button type="button" class="btn btn-sm" onclick={clearAll}>
      {t("common.clear")}
    </button>
  </div>

  <div class="inputs-stack">
    <BinaryInput
      label={t("crypto.aes.secretKey")}
      hint={t("crypto.chacha.keyHint")}
      bind:format={keyFormat}
      bind:textValue={keyText}
      bind:fileValue={keyFile}
      generateSizes={[{ label: "256b (32 B)", bytes: 32 }]}
    />

    <BinaryInput
      label="Nonce"
      hint={nonceHint}
      bind:format={nonceFormat}
      bind:textValue={nonceText}
      bind:fileValue={nonceFile}
      generateSizes={nonceGenSizes}
    />

    {#if showAad}
      <BinaryInput
        label={t("crypto.aes.aad")}
        bind:format={aadFormat}
        bind:textValue={aadText}
        bind:fileValue={aadFile}
      />
    {/if}

    <BinaryInput
      label={operation === "encrypt" ? t("crypto.aes.plaintext") : t("crypto.aes.ciphertext")}
      hint={operation === "decrypt" ? t("crypto.chacha.ctTagHint") : ""}
      bind:format={dataFormat}
      bind:textValue={dataText}
      bind:fileValue={dataFile}
      multiline={true}
      rows={5}
    />
  </div>

  <div class="action-bar">
    <button type="button" class="btn btn-primary" onclick={runChaCha20} disabled={busy}>
      <Icon name={operation === "encrypt" ? "lock" : "unlock"} size={15} />
      <span>{operation === "encrypt" ? t("crypto.aes.runEncrypt") : t("crypto.aes.runDecrypt")}</span>
    </button>

    {#if outputBytes}
      <button type="button" class="btn" onclick={swapToOtherOperation}>
        <Icon name="arrow-left-right" size={14} />
        <span>
          {operation === "encrypt" ? t("crypto.aes.useForDecrypt") : t("crypto.aes.useForEncrypt")}
        </span>
      </button>
    {/if}
  </div>

  {#if error}
    <div class="alert alert-error mono">{error}</div>
  {/if}

  {#if outputBytes}
    <div class="output-card">
      <div class="field-header">
        <div class="out-meta">
          <span class="field-label">
            {operation === "encrypt" ? t("crypto.aes.ciphertext") : t("crypto.aes.plaintext")}
          </span>
          <span class="badge badge-success">{formatByteSize(outputBytes.length)} ({outputBytes.length} B)</span>
          {#if operation === "encrypt"}
            <span class="badge">Tag: 16 B</span>
          {/if}
        </div>

        <div class="out-actions">
          {#if operation === "encrypt"}
            <div class="segmented out-seg">
              <button
                type="button"
                class:active={encryptOutputFormat === "base64"}
                onclick={() => (encryptOutputFormat = "base64")}
              >
                Base64
              </button>
              <button
                type="button"
                class:active={encryptOutputFormat === "hex"}
                onclick={() => (encryptOutputFormat = "hex")}
              >
                Hex
              </button>
            </div>
          {:else}
            <div class="segmented out-seg">
              <button
                type="button"
                class:active={decryptOutputFormat === "text"}
                onclick={() => (decryptOutputFormat = "text")}
              >
                {t("crypto.fmt.text")}
              </button>
              <button
                type="button"
                class:active={decryptOutputFormat === "base64"}
                onclick={() => (decryptOutputFormat = "base64")}
              >
                Base64
              </button>
              <button
                type="button"
                class:active={decryptOutputFormat === "hex"}
                onclick={() => (decryptOutputFormat = "hex")}
              >
                Hex
              </button>
            </div>
          {/if}

          <CopyButton text={outputText} />
          <button type="button" class="btn btn-sm" onclick={downloadOutput}>
            <Icon name="download" size={14} />
            <span>{t("crypto.downloadBin")}</span>
          </button>
        </div>
      </div>

      <textarea class="textarea mono" rows="5" style="min-height: 110px" readonly value={outputText}></textarea>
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

  .out-meta,
  .out-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .out-seg button {
    padding: 3px 8px;
    font-size: 12px;
  }
</style>

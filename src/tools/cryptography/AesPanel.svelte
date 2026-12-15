<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import BinaryInput, { type FileValue } from "./BinaryInput.svelte";
  import { aesDecrypt, aesEncrypt, isXaes256Gcm, type AesMode, type AesPadding } from "./aes";
  import { readQueryBool, readQueryEnum, readQueryNumEnum, syncCryptoUrl } from "./url-state";
  import {
    bytesToBase64,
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
  let mode = $state<AesMode>(readQueryEnum(initSp, "mode", ["GCM", "CBC", "CTR", "ECB"] as const, "GCM"));
  let padding = $state<AesPadding>(readQueryEnum(initSp, "pad", ["pkcs7", "none"] as const, "pkcs7"));
  let tagLength = $state<96 | 104 | 112 | 120 | 128>(
    readQueryNumEnum(initSp, "tag", [96, 104, 112, 120, 128] as const, 128),
  );
  let counterLength = $state<number>(readQueryNumEnum(initSp, "ctr", [32, 64, 128] as const, 64));

  // Key input
  let keyFormat = $state<InputFormat>("hex");
  let keyText = $state("");
  let keyFile = $state<FileValue | null>(null);

  // IV input
  let ivFormat = $state<InputFormat>("hex");
  let ivText = $state("");
  let ivFile = $state<FileValue | null>(null);

  // Optional AAD (for GCM)
  let showAad = $state(readQueryBool(initSp, "aad", false));

  $effect(() => {
    syncCryptoUrl("aes", {
      op: operation !== "encrypt" ? operation : undefined,
      mode: mode !== "GCM" ? mode : undefined,
      pad: (mode === "CBC" || mode === "ECB") && padding !== "pkcs7" ? padding : undefined,
      tag: mode === "GCM" && tagLength !== 128 ? tagLength : undefined,
      ctr: mode === "CTR" && counterLength !== 64 ? counterLength : undefined,
      aad: mode === "GCM" && showAad ? 1 : undefined,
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

  async function runAes() {
    error = "";
    outputBytes = null;
    busy = true;
    try {
      const key = resolveBytes(keyFormat, keyText, keyFile);
      const iv = mode === "ECB" ? undefined : resolveBytes(ivFormat, ivText, ivFile);
      const data = resolveBytes(dataFormat, dataText, dataFile);
      const aad =
        mode === "GCM" && showAad && (aadFormat === "file" ? !!aadFile : aadText.length > 0)
          ? resolveBytes(aadFormat, aadText, aadFile)
          : undefined;

      const opts = {
        mode,
        key,
        iv,
        padding,
        aad,
        tagLength,
        counterLength,
      };

      const result = operation === "encrypt" ? await aesEncrypt(data, opts) : await aesDecrypt(data, opts);
      outputBytes = result;

      const preview =
        operation === "encrypt" ? encodeData(result, encryptOutputFormat) : encodeData(result, decryptOutputFormat);
      const algLabel = isXaes256Gcm(mode, key.length, iv?.length ?? 0)
        ? "XAES-256-GCM"
        : `AES-${key.length * 8}-${mode}`;
      historyStore.recordDebounced("cryptography", {
        summary: `${algLabel} ${operation === "encrypt" ? t("crypto.aes.encrypt") : t("crypto.aes.decrypt")}`,
        inputPreview:
          dataFormat === "file" && dataFile ? `${dataFile.name} (${formatByteSize(dataFile.size)})` : dataText,
        outputPreview: preview.slice(0, 160),
        params: { tab: "aes" },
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
    mode = "GCM";
    keyFormat = "hex";
    keyFile = null;
    keyText = bytesToHex(randomBytes(32));
    ivFormat = "hex";
    ivFile = null;
    ivText = bytesToHex(randomBytes(12));
    dataFormat = "text";
    dataFile = null;
    dataText = "Hello, PWAUtil Cryptography! 密码学工具测试";
    showAad = false;
    aadText = "";
    aadFile = null;
    outputBytes = null;
    error = "";
    void runAes();
  }

  function clearAll() {
    keyText = "";
    keyFile = null;
    ivText = "";
    ivFile = null;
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
    downloadBytes(outputBytes, `aes-${mode.toLowerCase()}-${ext}`);
  }

  let ivHint = $derived(
    mode === "GCM" ? t("crypto.aes.ivHintGcm") : mode === "CBC" || mode === "CTR" ? t("crypto.aes.ivHint16") : "",
  );

  let ivGenSizes = $derived(
    mode === "GCM"
      ? [
          { label: "12 B", bytes: 12 },
          { label: "16 B", bytes: 16 },
          { label: "24 B (XAES)", bytes: 24 },
        ]
      : [{ label: "16 B", bytes: 16 }],
  );

  let xaesActive = $derived.by(() => {
    if (mode !== "GCM") return false;
    try {
      const kLen = keyFormat === "file" ? (keyFile?.bytes.length ?? 0) : keyText.trim() ? decodeData(keyText, keyFormat).length : 0;
      const iLen = ivFormat === "file" ? (ivFile?.bytes.length ?? 0) : ivText.trim() ? decodeData(ivText, ivFormat).length : 0;
      return isXaes256Gcm(mode, kLen, iLen);
    } catch {
      return false;
    }
  });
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
      {#each ["GCM", "CBC", "CTR", "ECB"] as m (m)}
        <button
          type="button"
          class:active={mode === m}
          onclick={() => {
            mode = m as AesMode;
            outputBytes = null;
            error = "";
          }}
        >
          {m}
        </button>
      {/each}
    </div>

    {#if mode === "CBC" || mode === "ECB"}
      <label class="inline-opt">
        <span>{t("crypto.aes.padding")}</span>
        <select class="select opt-select" bind:value={padding}>
          <option value="pkcs7">PKCS#7</option>
          <option value="none">NoPadding</option>
        </select>
      </label>
    {/if}

    {#if mode === "GCM"}
      <label class="inline-opt">
        <span>Tag</span>
        <select class="select opt-select" bind:value={tagLength}>
          <option value={128}>128 bit</option>
          <option value={120}>120 bit</option>
          <option value={112}>112 bit</option>
          <option value={104}>104 bit</option>
          <option value={96}>96 bit</option>
        </select>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={showAad} />
        <span>AAD</span>
      </label>
    {/if}

    {#if mode === "CTR"}
      <label class="inline-opt">
        <span>Counter bits</span>
        <select class="select opt-select" bind:value={counterLength}>
          <option value={32}>32</option>
          <option value={64}>64</option>
          <option value={128}>128</option>
        </select>
      </label>
    {/if}

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-sm" onclick={loadSample}>
      {t("common.sample")}
    </button>
    <button type="button" class="btn btn-sm" onclick={clearAll}>
      {t("common.clear")}
    </button>
  </div>

  {#if mode === "ECB"}
    <div class="ecb-warning">
      {t("crypto.aes.ecbWarning")}
    </div>
  {:else if xaesActive}
    <div class="xaes-banner">
      <Icon name="sparkles" size={14} />
      <span>{t("crypto.aes.xaesActiveHint")}</span>
    </div>
  {/if}

  <div class="inputs-stack">
    <BinaryInput
      label={t("crypto.aes.secretKey")}
      hint={t("crypto.aes.keyHint")}
      bind:format={keyFormat}
      bind:textValue={keyText}
      bind:fileValue={keyFile}
      generateSizes={[
        { label: "128b", bytes: 16 },
        { label: "192b", bytes: 24 },
        { label: "256b", bytes: 32 },
      ]}
    />

    {#if mode !== "ECB"}
      <BinaryInput
        label={mode === "CTR" ? t("crypto.aes.counterIv") : t("crypto.aes.iv")}
        hint={ivHint}
        bind:format={ivFormat}
        bind:textValue={ivText}
        bind:fileValue={ivFile}
        generateSizes={ivGenSizes}
      />
    {/if}

    {#if mode === "GCM" && showAad}
      <BinaryInput
        label={t("crypto.aes.aad")}
        bind:format={aadFormat}
        bind:textValue={aadText}
        bind:fileValue={aadFile}
      />
    {/if}

    <BinaryInput
      label={operation === "encrypt" ? t("crypto.aes.plaintext") : t("crypto.aes.ciphertext")}
      bind:format={dataFormat}
      bind:textValue={dataText}
      bind:fileValue={dataFile}
      multiline={true}
      rows={5}
    />
  </div>

  <div class="action-bar">
    <button type="button" class="btn btn-primary" onclick={runAes} disabled={busy}>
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
          {#if xaesActive}
            <span class="badge badge-primary">XAES-256-GCM</span>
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

  .ecb-warning {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 12px;
  }

  .xaes-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 12px;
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

  :global(.segmented button) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
</style>

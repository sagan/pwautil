<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    ENCODINGS,
    ENCODING_GROUPS,
    getEncodingSpec,
    textToBytes,
    bytesToText,
    hexToBytes,
    bytesToHex,
    type EncodingId,
    type EncodingOptions,
  } from "./encodings";

  const QUICK_ENCODINGS: EncodingId[] = [
    "base64",
    "base32",
    "base62",
    "base85",
    "base122",
    "base58",
    "base45",
    "base16",
    "base91",
  ];

  const params = createToolParams({
    input: "",
    mode: "encode",
    encoding: "base64",
    variant: "standard",
    padding: true as boolean,
    wrapDelimiters: true as boolean,
    dataFormat: "utf8",
    urlSafe: false as boolean,
  });

  // Backwards compatibility for legacy ?urlSafe=true links
  $effect(() => {
    if (params.state.urlSafe) {
      params.state.encoding = "base64";
      params.state.variant = "urlsafe";
      params.state.padding = false;
      params.state.urlSafe = false;
    }
  });

  let showCompare = $state(false);
  let fileBytes = $state<Uint8Array | null>(null);
  let fileName = $state("");
  let fileMime = $state("application/octet-stream");
  let fileAsDataUrl = $state(true);
  let isDraggingFile = $state(false);

  const spec = $derived(getEncodingSpec(params.state.encoding));

  const activeVariant = $derived.by(() => {
    if (!spec.variants || spec.variants.length === 0) return undefined;
    const exists = spec.variants.some((v) => v.id === params.state.variant);
    return exists ? params.state.variant : spec.defaultVariant ?? spec.variants[0].id;
  });

  const currentOptions = $derived<EncodingOptions>({
    variant: activeVariant,
    padding: params.state.padding,
    wrapDelimiters: params.state.wrapDelimiters,
  });

  const showPaddingOption = $derived(
    params.state.mode === "encode" && Boolean(spec.supportsPadding),
  );

  const showWrapperOption = $derived(
    params.state.mode === "encode" &&
      Boolean(spec.supportsWrapper) &&
      (spec.id !== "base85" || activeVariant === "adobe"),
  );

  const samplePlaceholder = $derived.by(() => {
    if (params.state.mode === "encode") {
      return params.state.dataFormat === "hex"
        ? "48 65 6C 6C 6F 2C 20 50 57 41 55 74 69 6C 21"
        : "Hello, PWAUtil! 你好世界";
    }
    try {
      return spec.encode(textToBytes("Hello, PWAUtil!"), currentOptions);
    } catch {
      return spec.sampleEncoded;
    }
  });

  function selectEncoding(id: EncodingId) {
    const next = getEncodingSpec(id);
    params.state.encoding = next.id;
    params.state.variant = next.defaultVariant ?? "";
    params.state.padding = next.defaultPadding ?? true;
    params.state.wrapDelimiters = next.defaultWrapper ?? true;
  }

  function selectVariant(variantId: string) {
    params.state.variant = variantId;
    const v = spec.variants?.find((item) => item.id === variantId);
    if (v?.defaultPadding !== undefined) {
      params.state.padding = v.defaultPadding;
    }
  }

  interface ComputedResult {
    output: string;
    error: string;
    inputBytes: number;
    outputBytes: number;
    outputChars: number;
    decodedBytes: Uint8Array | null;
    invalidUtf8: boolean;
  }

  const computed = $derived.by<ComputedResult>(() => {
    const input = params.state.input;
    if (!input) {
      return {
        output: "",
        error: "",
        inputBytes: 0,
        outputBytes: 0,
        outputChars: 0,
        decodedBytes: null,
        invalidUtf8: false,
      };
    }

    try {
      if (params.state.mode === "encode") {
        const bytes = params.state.dataFormat === "hex" ? hexToBytes(input) : textToBytes(input);
        const output = spec.encode(bytes, currentOptions);
        const outputBytes = textToBytes(output).length;
        return {
          output,
          error: "",
          inputBytes: bytes.length,
          outputBytes,
          outputChars: output.length,
          decodedBytes: null,
          invalidUtf8: false,
        };
      } else {
        const bytes = spec.decode(input, currentOptions);
        const inputBytes = textToBytes(input).length;
        if (params.state.dataFormat === "hex") {
          const output = bytesToHex(bytes, true, true);
          return {
            output,
            error: "",
            inputBytes,
            outputBytes: bytes.length,
            outputChars: output.length,
            decodedBytes: bytes,
            invalidUtf8: false,
          };
        } else {
          const { text, validUtf8 } = bytesToText(bytes);
          return {
            output: text,
            error: "",
            inputBytes,
            outputBytes: bytes.length,
            outputChars: text.length,
            decodedBytes: bytes,
            invalidUtf8: !validUtf8,
          };
        }
      }
    } catch (e) {
      return {
        output: "",
        error: e instanceof Error ? e.message : String(e),
        inputBytes: 0,
        outputBytes: 0,
        outputChars: 0,
        decodedBytes: null,
        invalidUtf8: false,
      };
    }
  });

  const compareRows = $derived.by(() => {
    if (!showCompare || params.state.mode !== "encode" || !params.state.input) return [];
    let bytes: Uint8Array;
    try {
      bytes =
        params.state.dataFormat === "hex"
          ? hexToBytes(params.state.input)
          : textToBytes(params.state.input);
    } catch {
      return [];
    }
    return ENCODINGS.map((item) => {
      const encoded = item.encode(bytes, {
        variant: item.defaultVariant,
        padding: item.defaultPadding,
        wrapDelimiters: item.defaultWrapper,
      });
      const outBytes = textToBytes(encoded).length;
      const overhead =
        bytes.length > 0 ? (((outBytes - bytes.length) / bytes.length) * 100).toFixed(1) : "0.0";
      return {
        spec: item,
        encoded,
        outChars: encoded.length,
        outBytes,
        overhead,
      };
    });
  });

  const fileEncoded = $derived.by(() => {
    if (!fileBytes) return "";
    if (spec.id === "base64" && fileAsDataUrl) {
      const b64 = spec.encode(fileBytes, { variant: "standard", padding: true });
      return `data:${fileMime || "application/octet-stream"};base64,${b64}`;
    }
    return spec.encode(fileBytes, currentOptions);
  });

  const fileOutputBytes = $derived(fileEncoded ? textToBytes(fileEncoded).length : 0);

  $effect(() => {
    params.syncToUrl();
    if (computed.output && !computed.error) {
      historyStore.recordDebounced("base64", {
        summary: `${spec.shortName} ${params.state.mode === "encode" ? t("base64.encode") : t("base64.decode")}`,
        inputPreview: params.state.input,
        outputPreview: computed.output,
        params: { ...params.state },
      });
    }
  });

  function swap() {
    if (!computed.output) return;
    params.state.input = computed.output;
    params.state.mode = params.state.mode === "encode" ? "decode" : "encode";
  }

  function loadFile(file: File) {
    fileName = file.name;
    fileMime = file.type || "application/octet-stream";
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        fileBytes = new Uint8Array(reader.result);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function handleFileInput(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) loadFile(file);
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDraggingFile = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) loadFile(file);
  }

  function downloadBytes(bytes: Uint8Array, filename: string, mime = "application/octet-stream") {
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadText(text: string, filename: string) {
    downloadBytes(textToBytes(text), filename, "text/plain;charset=utf-8");
  }

  function formatOverhead(rawBytes: number, encodedBytes: number): string {
    if (rawBytes === 0) return "0%";
    const pct = ((encodedBytes - rawBytes) / rawBytes) * 100;
    return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
  }
</script>

<div class="panel">
  <!-- Quick-pick chips for common binary-to-text encodings -->
  <div class="quick-bar">
    {#each QUICK_ENCODINGS as id}
      {@const item = getEncodingSpec(id)}
      <button
        type="button"
        class="chip"
        class:active={spec.id === id}
        onclick={() => selectEncoding(id)}
      >
        {item.shortName}
      </button>
    {/each}
  </div>

  <!-- Primary toolbar -->
  <div class="toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={params.state.mode === "encode"}
        onclick={() => (params.state.mode = "encode")}
      >
        {t("base64.encode")}
      </button>
      <button
        type="button"
        class:active={params.state.mode === "decode"}
        onclick={() => (params.state.mode = "decode")}
      >
        {t("base64.decode")}
      </button>
    </div>

    <select
      class="select scheme-select"
      aria-label={t("codec.scheme")}
      value={spec.id}
      onchange={(e) => selectEncoding((e.currentTarget as HTMLSelectElement).value as EncodingId)}
    >
      {#each ENCODING_GROUPS as group}
        <optgroup label={t(group.labelKey)}>
          {#each ENCODINGS.filter((e) => e.group === group.id) as item}
            <option value={item.id}>{item.name} ({item.efficiency})</option>
          {/each}
        </optgroup>
      {/each}
    </select>

    {#if spec.variants && spec.variants.length > 0}
      <select
        class="select variant-select"
        aria-label={t("codec.variant")}
        value={activeVariant}
        onchange={(e) => selectVariant((e.currentTarget as HTMLSelectElement).value)}
      >
        {#each spec.variants as v}
          <option value={v.id}>{t(v.labelKey)}</option>
        {/each}
      </select>
    {/if}

    <div class="segmented" title={t("codec.dataFormatHint")}>
      <button
        type="button"
        class:active={params.state.dataFormat === "utf8"}
        onclick={() => (params.state.dataFormat = "utf8")}
      >
        UTF-8
      </button>
      <button
        type="button"
        class:active={params.state.dataFormat === "hex"}
        onclick={() => (params.state.dataFormat = "hex")}
      >
        Hex
      </button>
    </div>

    {#if showPaddingOption}
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.padding} />
        <span>{t("codec.padding")}</span>
      </label>
    {/if}

    {#if showWrapperOption && spec.wrapperLabelKey}
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.wrapDelimiters} />
        <span>{t(spec.wrapperLabelKey)}</span>
      </label>
    {/if}

    <div class="toolbar-spacer"></div>

    {#if params.state.mode === "encode"}
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={showCompare}
        onclick={() => (showCompare = !showCompare)}
      >
        {t("codec.compareAll")}
      </button>
    {/if}
    <button type="button" class="btn btn-sm" onclick={swap} disabled={!computed.output}>
      {t("common.swap")}
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        params.state.input = "";
      }}
    >
      {t("common.clear")}
    </button>
  </div>

  <!-- Scheme info & live stats -->
  <div class="info-bar">
    <div class="info-left">
      <span class="badge">{spec.name}</span>
      <span class="badge badge-muted">{t("codec.efficiency")}: {spec.efficiency}</span>
      <span class="info-desc">{t(spec.descKey)}</span>
    </div>
    {#if params.state.input && !computed.error}
      <div class="info-stats mono">
        {#if params.state.mode === "encode"}
          <span>{computed.inputBytes} B → {computed.outputChars} chars</span>
          {#if computed.outputBytes !== computed.outputChars}
            <span>({computed.outputBytes} B UTF-8)</span>
          {/if}
          <span class="stat-ratio">{formatOverhead(computed.inputBytes, computed.outputBytes)}</span>
        {:else}
          <span>{params.state.input.length} chars → {computed.outputBytes} B</span>
        {/if}
      </div>
    {/if}
  </div>

  {#if spec.noteKey}
    <div class="info-note">{t(spec.noteKey)}</div>
  {/if}

  <!-- Main split I/O -->
  <div class="split-grid">
    <div class="field-group">
      <div class="field-header">
        <span class="field-label">
          {t("common.input")}
          ({params.state.mode === "encode"
            ? params.state.dataFormat === "hex"
              ? "Hex"
              : "UTF-8"
            : spec.shortName})
        </span>
      </div>
      <textarea
        class="textarea mono"
        rows="10"
        placeholder={samplePlaceholder}
        bind:value={params.state.input}
      ></textarea>
    </div>

    <div class="field-group">
      <div class="field-header">
        <span class="field-label">
          {t("common.output")}
          ({params.state.mode === "encode"
            ? spec.shortName
            : params.state.dataFormat === "hex"
              ? "Hex"
              : "UTF-8"})
        </span>
        <div class="header-actions">
          {#if params.state.mode === "decode" && computed.decodedBytes && computed.decodedBytes.length > 0}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() =>
                computed.decodedBytes && downloadBytes(computed.decodedBytes, "decoded.bin")}
            >
              {t("codec.downloadBinary")}
            </button>
          {/if}
          {#if params.state.mode === "encode" && spec.id === "base122" && computed.output}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => downloadText(computed.output, "encoded.b122.txt")}
            >
              {t("codec.downloadUtf8")}
            </button>
          {/if}
          <CopyButton text={computed.output} />
        </div>
      </div>
      <textarea class="textarea mono" rows="10" readonly value={computed.output}></textarea>
    </div>
  </div>

  {#if computed.invalidUtf8}
    <div class="alert alert-warn">
      <span>{t("codec.invalidUtf8Hint")}</span>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => (params.state.dataFormat = "hex")}
      >
        {t("codec.switchToHex")}
      </button>
    </div>
  {/if}

  {#if computed.error}
    <div class="alert alert-error mono">{computed.error}</div>
  {/if}

  <!-- Compare all encodings table -->
  {#if showCompare && params.state.mode === "encode"}
    <div class="compare-box">
      <div class="field-header">
        <span class="field-label">{t("codec.compareTitle")}</span>
      </div>
      {#if compareRows.length === 0}
        <div class="compare-empty">{t("codec.compareEmpty")}</div>
      {:else}
        <div class="compare-table-wrap">
          <table class="compare-table">
            <thead>
              <tr>
                <th>{t("codec.scheme")}</th>
                <th>{t("codec.efficiency")}</th>
                <th>{t("codec.size")}</th>
                <th>{t("common.output")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each compareRows as row}
                <tr class:active-row={row.spec.id === spec.id}>
                  <td>
                    <button
                      type="button"
                      class="scheme-link"
                      onclick={() => selectEncoding(row.spec.id)}
                    >
                      {row.spec.name}
                    </button>
                  </td>
                  <td class="mono nowrap">{row.spec.efficiency}</td>
                  <td class="mono nowrap">
                    {row.outBytes} B ({Number(row.overhead) >= 0 ? "+" : ""}{row.overhead}%)
                  </td>
                  <td class="mono output-cell">
                    <div class="output-preview">{row.encoded}</div>
                  </td>
                  <td class="nowrap">
                    <CopyButton text={row.encoded} />
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}

  <!-- File encoder -->
  <div class="file-box">
    <label
      class="file-drop"
      class:dragging={isDraggingFile}
      ondragover={(e) => {
        e.preventDefault();
        isDraggingFile = true;
      }}
      ondragleave={() => (isDraggingFile = false)}
      ondrop={handleDrop}
    >
      <span>{t("codec.dropFile", { scheme: spec.name })}</span>
      <input type="file" onchange={handleFileInput} />
    </label>

    {#if fileBytes}
      <div class="field-group" style="margin-top:10px">
        <div class="field-header">
          <span class="field-label">
            {fileName} ({fileBytes.length} B → {fileEncoded.length} chars / {fileOutputBytes} B,
            {formatOverhead(fileBytes.length, fileOutputBytes)})
          </span>
          <div class="header-actions">
            {#if spec.id === "base64"}
              <label class="checkbox-label">
                <input type="checkbox" bind:checked={fileAsDataUrl} />
                <span>Data URL</span>
              </label>
            {/if}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => downloadText(fileEncoded, `${fileName}.${spec.id}.txt`)}
            >
              {t("codec.downloadText")}
            </button>
            <CopyButton text={fileEncoded} />
          </div>
        </div>
        <textarea class="textarea mono" rows="4" readonly value={fileEncoded}></textarea>
      </div>
    {/if}
  </div>
</div>

<style>
  .quick-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }

  .chip {
    border: 1px solid var(--border-strong);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border-radius: 999px;
    padding: 4px 11px;
    font-size: 12px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s,
      border-color 0.15s;
  }

  .chip:hover {
    border-color: var(--primary);
    color: var(--text);
  }

  .chip.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .scheme-select {
    width: auto;
    min-width: 190px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .variant-select {
    width: auto;
    min-width: 165px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .info-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 11px;
    margin-bottom: 12px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 12px;
  }

  .info-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
    font-size: 11px;
  }

  .badge-muted {
    background: var(--bg-elevated);
    color: var(--text-secondary);
    border: 1px solid var(--border);
  }

  .info-desc {
    color: var(--text-secondary);
  }

  .info-stats {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .stat-ratio {
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    font-weight: 600;
    color: var(--text);
  }

  .info-note {
    margin-bottom: 12px;
    padding: 8px 11px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 12px;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .alert-warn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 12px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 13px;
  }

  .compare-box {
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
  }

  .compare-empty {
    font-size: 13px;
    color: var(--text-muted);
    padding: 12px 0;
  }

  .compare-table-wrap {
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    margin-top: 8px;
  }

  .compare-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }

  .compare-table th,
  .compare-table td {
    padding: 8px 10px;
    text-align: left;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }

  .compare-table th {
    background: var(--bg-subtle);
    color: var(--text-muted);
    font-weight: 600;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .compare-table tbody tr:last-child td {
    border-bottom: none;
  }

  .compare-table tbody tr.active-row {
    background: var(--primary-soft);
  }

  .scheme-link {
    background: none;
    border: none;
    padding: 0;
    color: var(--primary);
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
  }

  .scheme-link:hover {
    text-decoration: underline;
  }

  .nowrap {
    white-space: nowrap;
  }

  .output-cell {
    max-width: 420px;
  }

  .output-preview {
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
  }

  .file-box {
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
  }

  .file-drop {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--radius-md);
    color: var(--text-secondary);
    cursor: pointer;
    text-align: center;
    font-size: 13px;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .file-drop:hover,
  .file-drop.dragging {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .file-drop input {
    display: none;
  }
</style>

<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import AutocompleteInput from "./AutocompleteInput.svelte";
  import { COMMON_HEADER_NAMES, getHeaderValueSuggestions } from "./header-suggestions";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    buildFinalUrl,
    extractQueryFromUrl,
    generateOutput,
    parseCurlCommand,
  } from "./generators";
  import {
    createDefaultSpec,
    createEmptyItem,
    type AuthType,
    type BodyType,
    type HttpMethod,
    type HttpRequestSpec,
    type KeyValueItem,
    type OutputFormat,
  } from "./types";

  type EditorTab = "params" | "headers" | "auth" | "cookies" | "body" | "options";

  const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
  const RAW_CONTENT_TYPES = [
    "text/plain",
    "application/xml",
    "application/graphql",
    "text/html",
    "application/javascript",
  ];

  const HEADER_PRESETS: { label: string; key: string; value: string }[] = [
    { label: "JSON Content-Type", key: "Content-Type", value: "application/json" },
    { label: "Accept JSON", key: "Accept", value: "application/json" },
    { label: "No-Cache", key: "Cache-Control", value: "no-cache" },
    { label: "User-Agent", key: "User-Agent", value: "pwautil-http-builder/1.0" },
  ];

  const params = createToolParams({
    format: "curl" as string,
    spec: "",
  });

  function loadInitialSpec(): HttpRequestSpec {
    if (params.state.spec) {
      try {
        const parsed = JSON.parse(params.state.spec) as Partial<HttpRequestSpec>;
        const def = createDefaultSpec();
        return {
          ...def,
          ...parsed,
          auth: { ...def.auth, ...(parsed.auth || {}) },
          options: { ...def.options, ...(parsed.options || {}) },
          queryParams: Array.isArray(parsed.queryParams) ? parsed.queryParams : def.queryParams,
          headers: Array.isArray(parsed.headers) ? parsed.headers : def.headers,
          cookies: Array.isArray(parsed.cookies) ? parsed.cookies : def.cookies,
          formParams: Array.isArray(parsed.formParams) ? parsed.formParams : def.formParams,
          multipartParams: Array.isArray(parsed.multipartParams) ? parsed.multipartParams : def.multipartParams,
        };
      } catch {
        // fallback to default
      }
    }
    return createDefaultSpec();
  }

  let spec = $state<HttpRequestSpec>(loadInitialSpec());
  let activeTab = $state<EditorTab>("params");
  let showImport = $state(false);
  let curlImportText = $state("");
  let importError = $state("");

  let outputFormat = $derived<OutputFormat>(
    params.state.format === "powershell" || params.state.format === "fetch"
      ? params.state.format
      : "curl",
  );

  let finalUrl = $derived(buildFinalUrl(spec));
  let hasInlineQuery = $derived(spec.url.includes("?"));
  let generatedCode = $derived(generateOutput(spec, outputFormat));

  let activeParamsCount = $derived(
    spec.queryParams.filter((p) => p.enabled && p.key.trim() !== "").length,
  );
  let activeHeadersCount = $derived(
    spec.headers.filter((h) => h.enabled && h.key.trim() !== "").length,
  );
  let activeCookiesCount = $derived(
    spec.cookies.filter((c) => c.enabled && c.key.trim() !== "").length,
  );

  let jsonStatus = $derived.by(() => {
    if (spec.bodyType !== "json" || !spec.jsonBody.trim()) return { valid: true, error: "" };
    try {
      JSON.parse(spec.jsonBody);
      return { valid: true, error: "" };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Sync spec -> URL params & history
  $effect(() => {
    const serialized = JSON.stringify(spec);
    params.state.spec = serialized;
    params.syncToUrl();

    if (finalUrl && generatedCode) {
      historyStore.recordDebounced("http-builder", {
        summary: `${spec.method} ${finalUrl}`,
        inputPreview: `${spec.method} ${spec.url}`,
        outputPreview: generatedCode,
        params: { format: outputFormat, spec: serialized },
      });
    }
  });

  function addItem(list: KeyValueItem[], fieldType?: "text" | "file") {
    list.push(createEmptyItem(fieldType));
  }

  function removeItem(list: KeyValueItem[], id: string) {
    const idx = list.findIndex((item) => item.id === id);
    if (idx >= 0) list.splice(idx, 1);
  }

  function addHeaderPreset(key: string, value: string) {
    const existing = spec.headers.find((h) => h.key.toLowerCase() === key.toLowerCase());
    if (existing) {
      existing.enabled = true;
      existing.value = value;
    } else {
      const item = createEmptyItem();
      item.key = key;
      item.value = value;
      spec.headers.push(item);
    }
  }

  function extractQuery() {
    const res = extractQueryFromUrl(spec.url);
    if (!res) return;
    spec.url = res.baseUrl;
    for (const p of res.params) {
      spec.queryParams.push(p);
    }
    activeTab = "params";
  }

  function formatJsonBody() {
    if (!spec.jsonBody.trim()) return;
    try {
      spec.jsonBody = JSON.stringify(JSON.parse(spec.jsonBody), null, 2);
    } catch {
      // ignore invalid JSON
    }
  }

  function loadSample(kind: "get" | "post-json" | "post-form" | "auth") {
    const next = createDefaultSpec();
    if (kind === "get") {
      next.method = "GET";
      next.url = "https://api.example.com/v1/users";
      next.queryParams = [
        { id: "s1", enabled: true, key: "page", value: "1" },
        { id: "s2", enabled: true, key: "q", value: "alice smith" },
      ];
      next.bodyType = "none";
      activeTab = "params";
    } else if (kind === "post-json") {
      next.method = "POST";
      next.url = "https://api.example.com/v1/orders";
      next.queryParams = [];
      next.headers = [
        { id: "s1", enabled: true, key: "Accept", value: "application/json" },
        { id: "s2", enabled: true, key: "X-Request-Id", value: "req-12345" },
      ];
      next.bodyType = "json";
      next.jsonBody = JSON.stringify(
        {
          orderId: "ORD-2026-001",
          items: [{ sku: "KB-01", qty: 2 }],
          note: "Handle with \"care\"",
        },
        null,
        2,
      );
      activeTab = "body";
    } else if (kind === "post-form") {
      next.method = "POST";
      next.url = "https://auth.example.com/oauth/token";
      next.queryParams = [];
      next.headers = [];
      next.bodyType = "form-urlencoded";
      next.formParams = [
        { id: "s1", enabled: true, key: "grant_type", value: "client_credentials" },
        { id: "s2", enabled: true, key: "scope", value: "read write" },
      ];
      activeTab = "body";
    } else if (kind === "auth") {
      next.method = "GET";
      next.url = "https://api.example.com/v1/me";
      next.queryParams = [];
      next.auth.type = "bearer";
      next.auth.bearerToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.demo";
      next.cookies = [{ id: "c1", enabled: true, key: "session_id", value: "abc123" }];
      activeTab = "auth";
    }
    spec = next;
  }

  function handleImportCurl() {
    importError = "";
    const result = parseCurlCommand(curlImportText);
    if (!result.ok) {
      importError = result.error;
      return;
    }
    spec = result.spec;
    showImport = false;
    curlImportText = "";
  }

  function resetAll() {
    spec = createDefaultSpec();
    params.state.format = "curl";
    showImport = false;
    importError = "";
  }
</script>

<div class="http-builder">
  <!-- Notice + Top Toolbar -->
  <div class="panel">
    <div class="toolbar">
      <span class="badge badge-primary">
        <Icon name="shield" size={13} />
        {t("http.noSendNotice")}
      </span>

      <div class="toolbar-spacer"></div>

      <button type="button" class="btn btn-sm" onclick={() => loadSample("get")}>
        {t("http.sampleGet")}
      </button>
      <button type="button" class="btn btn-sm" onclick={() => loadSample("post-json")}>
        {t("http.samplePostJson")}
      </button>
      <button type="button" class="btn btn-sm" onclick={() => loadSample("post-form")}>
        {t("http.samplePostForm")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={showImport}
        onclick={() => {
          showImport = !showImport;
          importError = "";
        }}
      >
        <Icon name="upload" size={14} />
        {t("http.importCurl")}
      </button>
      <button type="button" class="btn btn-sm" onclick={resetAll}>
        {t("common.reset")}
      </button>
    </div>

    {#if showImport}
      <div class="import-box">
        <div class="field-header">
          <span class="field-label">{t("http.importCurlTitle")}</span>
          <button type="button" class="btn btn-ghost btn-sm" onclick={() => (showImport = false)}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <textarea
          class="textarea mono import-textarea"
          rows="3"
          placeholder={t("http.importCurlPlaceholder")}
          bind:value={curlImportText}
        ></textarea>
        {#if importError}
          <div class="alert alert-error">{importError}</div>
        {/if}
        <div class="import-actions">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            disabled={!curlImportText.trim()}
            onclick={handleImportCurl}
          >
            {t("http.importApply")}
          </button>
        </div>
      </div>
    {/if}

    <!-- Method + URL Bar -->
    <div class="request-bar">
      <select class="select method-select mono" bind:value={spec.method} aria-label={t("http.method")}>
        {#each METHODS as m}
          <option value={m}>{m}</option>
        {/each}
      </select>

      <input
        type="text"
        class="input mono url-input"
        placeholder="https://api.example.com/v1/resource"
        bind:value={spec.url}
        aria-label={t("http.url")}
      />

      {#if hasInlineQuery}
        <button type="button" class="btn btn-sm" onclick={extractQuery} title={t("http.extractQuery")}>
          {t("http.extractQuery")}
        </button>
      {/if}
    </div>

    {#if finalUrl && finalUrl !== spec.url.trim()}
      <div class="final-url-bar">
        <span class="final-url-label">{t("http.finalUrl")}:</span>
        <code class="final-url-text mono">{finalUrl}</code>
        <CopyButton text={finalUrl} />
      </div>
    {/if}

    <!-- Section Tabs -->
    <div class="tabs-bar">
      <div class="segmented" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "params"}
          class:active={activeTab === "params"}
          onclick={() => (activeTab = "params")}
        >
          {t("http.tabParams")}
          {#if activeParamsCount > 0}
            <span class="tab-count">{activeParamsCount}</span>
          {/if}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "headers"}
          class:active={activeTab === "headers"}
          onclick={() => (activeTab = "headers")}
        >
          {t("http.tabHeaders")}
          {#if activeHeadersCount > 0}
            <span class="tab-count">{activeHeadersCount}</span>
          {/if}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "auth"}
          class:active={activeTab === "auth"}
          onclick={() => (activeTab = "auth")}
        >
          {t("http.tabAuth")}
          {#if spec.auth.type !== "none"}
            <span class="tab-dot"></span>
          {/if}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "cookies"}
          class:active={activeTab === "cookies"}
          onclick={() => (activeTab = "cookies")}
        >
          {t("http.tabCookies")}
          {#if activeCookiesCount > 0}
            <span class="tab-count">{activeCookiesCount}</span>
          {/if}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "body"}
          class:active={activeTab === "body"}
          onclick={() => (activeTab = "body")}
        >
          {t("http.tabBody")}
          {#if spec.bodyType !== "none"}
            <span class="tab-dot"></span>
          {/if}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "options"}
          class:active={activeTab === "options"}
          onclick={() => (activeTab = "options")}
        >
          {t("http.tabOptions")}
        </button>
      </div>
    </div>

    <!-- Tab Panels -->
    <div class="tab-panel">
      {#if activeTab === "params"}
        <div class="kv-list">
          {#each spec.queryParams as item (item.id)}
            <div class="kv-row">
              <input type="checkbox" class="kv-check" bind:checked={item.enabled} aria-label={t("http.enabled")} />
              <input type="text" class="input mono" placeholder={t("http.keyPlaceholder")} bind:value={item.key} />
              <input type="text" class="input mono" placeholder={t("http.valuePlaceholder")} bind:value={item.value} />
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onclick={() => removeItem(spec.queryParams, item.id)}
                title={t("http.remove")}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          {/each}
          <div class="kv-actions">
            <button type="button" class="btn btn-sm" onclick={() => addItem(spec.queryParams)}>
              + {t("http.addParam")}
            </button>
          </div>
        </div>
      {:else if activeTab === "headers"}
        <div class="preset-chips">
          <span class="preset-label">{t("http.quickAdd")}:</span>
          {#each HEADER_PRESETS as preset}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => addHeaderPreset(preset.key, preset.value)}
            >
              + {preset.label}
            </button>
          {/each}
        </div>
        <div class="kv-list">
          {#each spec.headers as item (item.id)}
            <div class="kv-row">
              <input type="checkbox" class="kv-check" bind:checked={item.enabled} aria-label={t("http.enabled")} />
              <AutocompleteInput
                bind:value={item.key}
                options={COMMON_HEADER_NAMES}
                placeholder={t("http.headerName")}
              />
              <AutocompleteInput
                bind:value={item.value}
                options={getHeaderValueSuggestions(item.key)}
                placeholder={t("http.headerValue")}
              />
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onclick={() => removeItem(spec.headers, item.id)}
                title={t("http.remove")}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          {/each}
          <div class="kv-actions">
            <button type="button" class="btn btn-sm" onclick={() => addItem(spec.headers)}>
              + {t("http.addHeader")}
            </button>
          </div>
        </div>
      {:else if activeTab === "auth"}
        <div class="auth-section">
          <div class="segmented">
            {#each (["none", "bearer", "basic", "apikey"] as AuthType[]) as kind}
              <button
                type="button"
                class:active={spec.auth.type === kind}
                onclick={() => (spec.auth.type = kind)}
              >
                {t(`http.auth.${kind}`)}
              </button>
            {/each}
          </div>

          {#if spec.auth.type === "bearer"}
            <div class="field-group">
              <span class="field-label">{t("http.bearerToken")}</span>
              <input
                type="text"
                class="input mono"
                placeholder="eyJhbGciOi..."
                bind:value={spec.auth.bearerToken}
              />
            </div>
          {:else if spec.auth.type === "basic"}
            <div class="split-grid">
              <div class="field-group">
                <span class="field-label">{t("http.username")}</span>
                <input type="text" class="input mono" bind:value={spec.auth.basicUsername} />
              </div>
              <div class="field-group">
                <span class="field-label">{t("http.password")}</span>
                <input type="text" class="input mono" bind:value={spec.auth.basicPassword} />
              </div>
            </div>
          {:else if spec.auth.type === "apikey"}
            <div class="apikey-grid">
              <div class="field-group">
                <span class="field-label">{t("http.keyPlaceholder")}</span>
                <input type="text" class="input mono" placeholder="X-API-Key" bind:value={spec.auth.apiKeyName} />
              </div>
              <div class="field-group">
                <span class="field-label">{t("http.valuePlaceholder")}</span>
                <input type="text" class="input mono" placeholder="secret-key" bind:value={spec.auth.apiKeyValue} />
              </div>
              <div class="field-group">
                <span class="field-label">{t("http.addTo")}</span>
                <select class="select" bind:value={spec.auth.apiKeyIn}>
                  <option value="header">Header</option>
                  <option value="query">Query Params</option>
                </select>
              </div>
            </div>
          {:else}
            <p class="muted-hint">{t("http.authNoneHint")}</p>
          {/if}
        </div>
      {:else if activeTab === "cookies"}
        <div class="kv-list">
          {#each spec.cookies as item (item.id)}
            <div class="kv-row">
              <input type="checkbox" class="kv-check" bind:checked={item.enabled} aria-label={t("http.enabled")} />
              <input type="text" class="input mono" placeholder={t("http.cookieName")} bind:value={item.key} />
              <input type="text" class="input mono" placeholder={t("http.cookieValue")} bind:value={item.value} />
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onclick={() => removeItem(spec.cookies, item.id)}
                title={t("http.remove")}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          {/each}
          <div class="kv-actions">
            <button type="button" class="btn btn-sm" onclick={() => addItem(spec.cookies)}>
              + {t("http.addCookie")}
            </button>
          </div>
        </div>
      {:else if activeTab === "body"}
        <div class="body-section">
          <div class="body-toolbar">
            <div class="segmented">
              {#each (["none", "json", "form-urlencoded", "multipart", "raw"] as BodyType[]) as bt}
                <button
                  type="button"
                  class:active={spec.bodyType === bt}
                  onclick={() => (spec.bodyType = bt)}
                >
                  {t(`http.body.${bt}`)}
                </button>
              {/each}
            </div>

            {#if spec.bodyType === "json"}
              <div class="toolbar-spacer"></div>
              {#if spec.jsonBody.trim()}
                <span class="badge" class:badge-success={jsonStatus.valid} class:badge-danger={!jsonStatus.valid}>
                  {jsonStatus.valid ? t("http.validJson") : t("http.invalidJson")}
                </span>
              {/if}
              <button type="button" class="btn btn-sm" disabled={!jsonStatus.valid} onclick={formatJsonBody}>
                {t("http.formatJson")}
              </button>
            {:else if spec.bodyType === "raw"}
              <div class="toolbar-spacer"></div>
              <select class="select" style="width: auto" bind:value={spec.rawContentType}>
                {#each RAW_CONTENT_TYPES as ct}
                  <option value={ct}>{ct}</option>
                {/each}
              </select>
            {/if}
          </div>

          {#if spec.bodyType === "none"}
            <p class="muted-hint">{t("http.bodyNoneHint")}</p>
          {:else if spec.bodyType === "json"}
            <textarea
              class="textarea mono body-textarea"
              rows="7"
              placeholder={'{\n  "key": "value"\n}'}
              bind:value={spec.jsonBody}
            ></textarea>
            {#if !jsonStatus.valid}
              <div class="alert alert-error">{jsonStatus.error}</div>
            {/if}
          {:else if spec.bodyType === "raw"}
            <textarea
              class="textarea mono body-textarea"
              rows="7"
              placeholder={t("http.rawBodyPlaceholder")}
              bind:value={spec.rawBody}
            ></textarea>
          {:else if spec.bodyType === "form-urlencoded"}
            <div class="kv-list">
              {#each spec.formParams as item (item.id)}
                <div class="kv-row">
                  <input type="checkbox" class="kv-check" bind:checked={item.enabled} aria-label={t("http.enabled")} />
                  <input type="text" class="input mono" placeholder={t("http.keyPlaceholder")} bind:value={item.key} />
                  <input type="text" class="input mono" placeholder={t("http.valuePlaceholder")} bind:value={item.value} />
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onclick={() => removeItem(spec.formParams, item.id)}
                    title={t("http.remove")}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              {/each}
              <div class="kv-actions">
                <button type="button" class="btn btn-sm" onclick={() => addItem(spec.formParams)}>
                  + {t("http.addField")}
                </button>
              </div>
            </div>
          {:else if spec.bodyType === "multipart"}
            <div class="kv-list">
              {#each spec.multipartParams as item (item.id)}
                <div class="kv-row kv-row-multipart">
                  <input type="checkbox" class="kv-check" bind:checked={item.enabled} aria-label={t("http.enabled")} />
                  <input type="text" class="input mono" placeholder={t("http.keyPlaceholder")} bind:value={item.key} />
                  <select class="select type-select" bind:value={item.fieldType}>
                    <option value="text">Text</option>
                    <option value="file">File</option>
                  </select>
                  <input
                    type="text"
                    class="input mono"
                    placeholder={item.fieldType === "file" ? "path/to/file.png" : t("http.valuePlaceholder")}
                    bind:value={item.value}
                  />
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onclick={() => removeItem(spec.multipartParams, item.id)}
                    title={t("http.remove")}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              {/each}
              <div class="kv-actions">
                <button type="button" class="btn btn-sm" onclick={() => addItem(spec.multipartParams, "text")}>
                  + {t("http.addField")}
                </button>
              </div>
            </div>
          {/if}
        </div>
      {:else if activeTab === "options"}
        <div class="options-grid">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={spec.options.followRedirects} />
            <span>{t("http.optFollowRedirects")}</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={spec.options.insecure} />
            <span>{t("http.optInsecure")}</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={spec.options.compressed} />
            <span>{t("http.optCompressed")}</span>
          </label>
          <div class="timeout-row">
            <span class="field-label">{t("http.optTimeout")}</span>
            <input
              type="number"
              min="0"
              step="1"
              class="input mono timeout-input"
              bind:value={spec.options.timeout}
            />
          </div>
        </div>
      {/if}
    </div>
  </div>

  <!-- Generated Output Panel -->
  <div class="panel">
    <div class="toolbar">
      <div class="segmented" role="tablist" aria-label={t("http.outputFormat")}>
        <button
          type="button"
          role="tab"
          aria-selected={outputFormat === "curl"}
          class:active={outputFormat === "curl"}
          onclick={() => (params.state.format = "curl")}
        >
          cURL
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={outputFormat === "powershell"}
          class:active={outputFormat === "powershell"}
          onclick={() => (params.state.format = "powershell")}
        >
          PowerShell
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={outputFormat === "fetch"}
          class:active={outputFormat === "fetch"}
          onclick={() => (params.state.format = "fetch")}
        >
          fetch
        </button>
      </div>

      {#if outputFormat === "curl"}
        <span class="badge">{t("http.curlHint")}</span>
      {/if}

      <div class="toolbar-spacer"></div>
      <CopyButton text={generatedCode} />
    </div>

    <textarea
      class="textarea mono output-textarea"
      rows={outputFormat === "curl" ? 5 : 12}
      readonly
      value={generatedCode}
      placeholder={t("http.emptyUrlHint")}
    ></textarea>
  </div>
</div>

<style>
  .http-builder {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .import-box {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    margin-bottom: 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .import-textarea {
    min-height: 74px;
  }

  .import-actions {
    display: flex;
    justify-content: flex-end;
  }

  .request-bar {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .method-select {
    width: 118px;
    flex-shrink: 0;
    font-weight: 700;
  }

  .url-input {
    flex: 1;
    min-width: 0;
  }

  .final-url-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding: 6px 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 12px;
  }

  .final-url-label {
    color: var(--text-muted);
    font-weight: 600;
    flex-shrink: 0;
  }

  .final-url-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-secondary);
  }

  .tabs-bar {
    margin-top: 14px;
    overflow-x: auto;
  }

  .tab-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 17px;
    height: 17px;
    padding: 0 5px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: var(--primary-soft);
    color: var(--primary);
    margin-left: 4px;
  }

  .tab-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--primary);
    margin-left: 5px;
    vertical-align: middle;
  }

  .tab-panel {
    margin-top: 12px;
  }

  .kv-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .kv-row {
    display: grid;
    grid-template-columns: 20px 1fr 1.4fr 32px;
    gap: 8px;
    align-items: center;
  }

  .kv-row-multipart {
    grid-template-columns: 20px 1fr 84px 1.4fr 32px;
  }

  .kv-check {
    accent-color: var(--primary);
    width: 15px;
    height: 15px;
    cursor: pointer;
  }

  .type-select {
    padding: 8px 6px;
  }

  .kv-actions {
    display: flex;
    gap: 8px;
    margin-top: 2px;
  }

  .preset-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 10px;
  }

  .preset-label {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .auth-section,
  .body-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .apikey-grid {
    display: grid;
    grid-template-columns: 1fr 1fr 150px;
    gap: 10px;
  }

  .body-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .body-textarea {
    min-height: 160px;
  }

  .options-grid {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px 24px;
    padding: 6px 2px;
  }

  .timeout-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .timeout-input {
    width: 90px;
    padding: 5px 8px;
  }

  .muted-hint {
    margin: 4px 0;
    color: var(--text-muted);
    font-size: 13px;
  }

  .output-textarea {
    min-height: 120px;
    word-break: break-all;
  }

  @media (max-width: 640px) {
    .request-bar {
      flex-wrap: wrap;
    }

    .method-select {
      width: 100%;
    }

    .kv-row,
    .kv-row-multipart,
    .apikey-grid {
      grid-template-columns: 1fr;
    }
  }
</style>

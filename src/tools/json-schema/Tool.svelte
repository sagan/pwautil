<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import { parseJson } from "../../lib/formats/json";
  import TreeView from "../json-formatter/TreeView.svelte";
  import {
    generateJsonSchema,
    type AdditionalPropertiesMode,
    type ArrayItemsMode,
    type JsonSchemaDraft,
    type JsonSchemaNode,
    type RequiredMode,
    type SchemaStats,
  } from "./schema-generator";

  type SampleKey = "user" | "api" | "order";

  const SAMPLES: Record<SampleKey, { title: string; json: string }> = {
    user: {
      title: "User",
      json: JSON.stringify(
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          username: "alice",
          email: "alice@example.com",
          age: 29,
          score: 98.5,
          active: true,
          website: "https://example.com/alice",
          birthDate: "1997-04-12",
          createdAt: "2026-12-15T08:30:00Z",
          roles: ["admin", "editor"],
          nickname: null,
          address: {
            city: "Shanghai",
            zip: "200000",
            ip: "192.168.1.10",
          },
        },
        null,
        2,
      ),
    },
    api: {
      title: "ApiResponse",
      json: JSON.stringify(
        {
          code: 200,
          message: "ok",
          timestamp: "2026-12-15T04:25:51Z",
          data: {
            total: 2,
            items: [
              { id: 1, name: "Item A", price: 19.99, tags: ["featured", "new"] },
              { id: 2, name: "Item B", price: 25, discount: 0.1, tags: [] },
            ],
          },
        },
        null,
        2,
      ),
    },
    order: {
      title: "Order",
      json: JSON.stringify(
        {
          orderId: "ORD-2026-0001",
          customer: {
            name: "Bob",
            email: "bob@shop.io",
            vip: false,
          },
          items: [
            { sku: "KB-01", qty: 1, unitPrice: 129.5 },
            { sku: "MS-02", qty: 2, unitPrice: 49, note: "Gift wrap" },
          ],
          coupons: ["SAVE10", 500],
          paidAt: "2026-12-15T09:15:30+08:00",
        },
        null,
        2,
      ),
    },
  };

  const DRAFTS: { id: JsonSchemaDraft; label: string }[] = [
    { id: "2020-12", label: "Draft 2020-12" },
    { id: "2019-09", label: "Draft 2019-09" },
    { id: "draft-07", label: "Draft-07" },
    { id: "draft-04", label: "Draft-04" },
  ];

  const params = createToolParams({
    input: "",
    draft: "2020-12",
    requiredMode: "all",
    additionalProperties: "unset",
    arrayItemsMode: "merge",
    detectFormat: true as boolean,
    inferInteger: true as boolean,
    includeExamples: false as boolean,
    includeDefault: false as boolean,
    title: "",
    indent: "2",
    minify: false as boolean,
  });

  let viewMode = $state<"code" | "tree">("code");
  let dragOver = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  let safeDraft = $derived<JsonSchemaDraft>(
    DRAFTS.some((d) => d.id === params.state.draft) ? (params.state.draft as JsonSchemaDraft) : "2020-12",
  );

  let safeRequiredMode = $derived<RequiredMode>(
    params.state.requiredMode === "non-null" || params.state.requiredMode === "none"
      ? params.state.requiredMode
      : "all",
  );

  let safeAdditionalProps = $derived<AdditionalPropertiesMode>(
    params.state.additionalProperties === "false" || params.state.additionalProperties === "true"
      ? params.state.additionalProperties
      : "unset",
  );

  let safeArrayMode = $derived<ArrayItemsMode>(
    params.state.arrayItemsMode === "tuple" || params.state.arrayItemsMode === "first"
      ? params.state.arrayItemsMode
      : "merge",
  );

  let safeIndent = $derived<"2" | "4" | "tab">(
    params.state.indent === "4" || params.state.indent === "tab" ? params.state.indent : "2",
  );

  interface ComputedResult {
    schema: JsonSchemaNode | null;
    output: string;
    error: string | null;
    errorLine?: number;
    errorColumn?: number;
    stats: SchemaStats | null;
    size: string;
  }

  let computed = $derived.by<ComputedResult>(() => {
    const trimmed = params.state.input.trim();
    if (!trimmed) {
      return { schema: null, output: "", error: null, stats: null, size: "0 B" };
    }

    const parsed = parseJson(trimmed);
    if (!parsed.ok) {
      return {
        schema: null,
        output: "",
        error: parsed.error ?? "Invalid JSON",
        errorLine: parsed.line,
        errorColumn: parsed.column,
        stats: null,
        size: "0 B",
      };
    }

    const { schema, stats } = generateJsonSchema(parsed.data, {
      draft: safeDraft,
      title: params.state.title,
      requiredMode: safeRequiredMode,
      additionalProperties: safeAdditionalProps,
      arrayItemsMode: safeArrayMode,
      detectFormat: params.state.detectFormat,
      inferInteger: params.state.inferInteger,
      includeExamples: params.state.includeExamples,
      includeDefault: params.state.includeDefault,
    });

    const space = params.state.minify ? undefined : safeIndent === "tab" ? "\t" : Number(safeIndent);
    const output = JSON.stringify(schema, null, space);
    const bytes = new TextEncoder().encode(output).length;

    return {
      schema,
      output,
      error: null,
      stats,
      size: formatBytes(bytes),
    };
  });

  $effect(() => {
    params.syncToUrl();
    if (computed.output && !computed.error) {
      const draftLabel = DRAFTS.find((d) => d.id === safeDraft)?.label ?? safeDraft;
      historyStore.recordDebounced("json-schema", {
        summary: `${draftLabel} (${computed.size})`,
        inputPreview: params.state.input.trim(),
        outputPreview: computed.output,
        params: { ...params.state },
      });
    }
  });

  function loadSample(key: SampleKey) {
    params.state.input = SAMPLES[key].json;
    params.state.title = SAMPLES[key].title;
  }

  function formatInputJson() {
    const parsed = parseJson(params.state.input);
    if (!parsed.ok) return;
    const space = safeIndent === "tab" ? "\t" : Number(safeIndent);
    params.state.input = JSON.stringify(parsed.data, null, space);
  }

  function handleFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        params.state.input = reader.result;
      }
    };
    reader.readAsText(file);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragOver = false;
    handleFile(e.dataTransfer?.files?.[0]);
  }

  function downloadSchema() {
    if (!computed.output) return;
    const baseName = params.state.title.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase() || "schema";
    const blob = new Blob([computed.output], { type: "application/schema+json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}.schema.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<div class="panel">
  <!-- Schema Options Row 1: Draft & Structural Rules -->
  <div class="config-bar">
    <div class="config-item">
      <label class="field-label" for="js-draft">{t("jsonSchema.draft")}</label>
      <select id="js-draft" class="select select-compact" bind:value={params.state.draft}>
        {#each DRAFTS as d}
          <option value={d.id}>{d.label}</option>
        {/each}
      </select>
    </div>

    <div class="config-item">
      <label class="field-label" for="js-required">{t("jsonSchema.required")}</label>
      <select id="js-required" class="select select-compact" bind:value={params.state.requiredMode}>
        <option value="all">{t("jsonSchema.requiredAll")}</option>
        <option value="non-null">{t("jsonSchema.requiredNonNull")}</option>
        <option value="none">{t("jsonSchema.requiredNone")}</option>
      </select>
    </div>

    <div class="config-item">
      <label class="field-label" for="js-addprops">{t("jsonSchema.additionalProperties")}</label>
      <select id="js-addprops" class="select select-compact" bind:value={params.state.additionalProperties}>
        <option value="unset">{t("jsonSchema.addPropsUnset")}</option>
        <option value="false">{t("jsonSchema.addPropsFalse")}</option>
        <option value="true">{t("jsonSchema.addPropsTrue")}</option>
      </select>
    </div>

    <div class="config-item">
      <label class="field-label" for="js-array">{t("jsonSchema.arrayMode")}</label>
      <select id="js-array" class="select select-compact" bind:value={params.state.arrayItemsMode}>
        <option value="merge">{t("jsonSchema.arrayMerge")}</option>
        <option value="tuple">{t("jsonSchema.arrayTuple")}</option>
        <option value="first">{t("jsonSchema.arrayFirst")}</option>
      </select>
    </div>

    <div class="config-item title-item">
      <label class="field-label" for="js-title">{t("jsonSchema.rootTitle")}</label>
      <input
        id="js-title"
        type="text"
        class="input input-compact"
        placeholder={t("jsonSchema.rootTitlePlaceholder")}
        bind:value={params.state.title}
      />
    </div>
  </div>

  <!-- Schema Options Row 2: Toggles, Formatting & Samples -->
  <div class="toolbar">
    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.detectFormat} />
      <span>{t("jsonSchema.detectFormat")}</span>
    </label>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.inferInteger} />
      <span>{t("jsonSchema.inferInteger")}</span>
    </label>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.includeExamples} disabled={safeDraft === "draft-04"} />
      <span>{t("jsonSchema.includeExamples")}</span>
    </label>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.includeDefault} />
      <span>{t("jsonSchema.includeDefault")}</span>
    </label>

    <div class="segmented">
      <button type="button" class:active={!params.state.minify} onclick={() => (params.state.minify = false)}>
        {t("json.format")}
      </button>
      <button type="button" class:active={params.state.minify} onclick={() => (params.state.minify = true)}>
        {t("json.minify")}
      </button>
    </div>

    {#if !params.state.minify}
      <select class="select" style="width:auto" bind:value={params.state.indent} aria-label={t("json.indent")}>
        <option value="2">{t("json.spaces2")}</option>
        <option value="4">{t("json.spaces4")}</option>
        <option value="tab">{t("json.tab")}</option>
      </select>
    {/if}

    <div class="toolbar-spacer"></div>

    <div class="sample-pills">
      <span class="field-label" style="margin-right:2px">{t("common.sample")}:</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => loadSample("user")}>
        {t("jsonSchema.sampleUser")}
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => loadSample("api")}>
        {t("jsonSchema.sampleApi")}
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => loadSample("order")}>
        {t("jsonSchema.sampleOrder")}
      </button>
    </div>

    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>
      {t("common.clear")}
    </button>
  </div>

  <!-- Split Editor Workspace -->
  <div class="split-grid">
    <!-- Input Pane -->
    <div
      class="field-group drop-zone"
      class:drag-over={dragOver}
      role="region"
      aria-label={t("jsonSchema.inputLabel")}
      ondragover={(e) => {
        e.preventDefault();
        dragOver = true;
      }}
      ondragleave={() => (dragOver = false)}
      ondrop={onDrop}
    >
      <div class="field-header">
        <div class="header-left">
          <span class="field-label">{t("jsonSchema.inputLabel")}</span>
          {#if params.state.input.trim()}
            <span class="badge" class:badge-success={!computed.error} class:badge-danger={!!computed.error}>
              {computed.error ? t("common.invalid") : t("common.valid")}
            </span>
          {/if}
        </div>
        <div class="header-actions">
          <button
            type="button"
            class="btn btn-sm"
            disabled={!params.state.input.trim() || !!computed.error}
            onclick={formatInputJson}
          >
            {t("jsonSchema.beautifyInput")}
          </button>
          <input
            bind:this={fileInputEl}
            type="file"
            accept=".json,.txt"
            style="display:none"
            onchange={(e) => handleFile((e.currentTarget as HTMLInputElement).files?.[0])}
          />
          <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
            {t("json.upload")}
          </button>
        </div>
      </div>
      <textarea
        class="textarea mono editor-area"
        rows="17"
        spellcheck="false"
        placeholder={t("jsonSchema.inputPlaceholder")}
        bind:value={params.state.input}></textarea>
    </div>

    <!-- Output Pane -->
    <div class="field-group">
      <div class="field-header">
        <div class="header-left">
          <span class="field-label">{t("jsonSchema.outputLabel")}</span>
          <span class="badge badge-info">{DRAFTS.find((d) => d.id === safeDraft)?.label}</span>
          {#if computed.schema && !computed.error}
            <div class="segmented mini-seg">
              <button type="button" class:active={viewMode === "code"} onclick={() => (viewMode = "code")}>
                {t("json.viewCode")}
              </button>
              <button type="button" class:active={viewMode === "tree"} onclick={() => (viewMode = "tree")}>
                {t("json.viewTree")}
              </button>
            </div>
          {/if}
        </div>
        <div class="header-actions">
          <CopyButton text={computed.output} />
          <button type="button" class="btn btn-sm" disabled={!computed.output} onclick={downloadSchema}>
            {t("common.download")}
          </button>
        </div>
      </div>

      {#if viewMode === "tree" && computed.schema && !computed.error}
        <div class="tree-panel">
          <TreeView value={computed.schema} />
        </div>
      {:else}
        <textarea
          class="textarea mono editor-area"
          rows="17"
          readonly
          spellcheck="false"
          placeholder={t("jsonSchema.outputPlaceholder")}
          value={computed.output}></textarea>
      {/if}
    </div>
  </div>

  <!-- Diagnostics & Stats -->
  {#if computed.error}
    <div class="alert alert-error mono">
      <div class="error-row">
        {#if computed.errorLine}
          <span class="badge badge-danger">
            {t("json.errorAt", { line: computed.errorLine, col: computed.errorColumn ?? 1 })}
          </span>
        {/if}
        <span>{computed.error}</span>
      </div>
    </div>
  {:else if computed.stats}
    <div class="alert alert-success stats-bar">
      <span>
        {t("jsonSchema.stats", {
          properties: computed.stats.properties,
          depth: computed.stats.maxDepth,
          size: computed.size,
        })}
      </span>
      {#if computed.stats.detectedFormats.length > 0}
        <span>· {t("jsonSchema.formatsDetected", { formats: computed.stats.detectedFormats.join(", ") })}</span>
      {/if}
    </div>
  {/if}
</div>

<style>
  .config-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 10px 14px;
    padding-bottom: 12px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }

  .config-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .title-item {
    flex: 1;
    min-width: 150px;
    max-width: 240px;
  }

  .select-compact,
  .input-compact {
    width: auto;
    min-width: 125px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .title-item .input-compact {
    width: 100%;
  }

  .sample-pills {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-wrap: wrap;
  }

  .header-left,
  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .editor-area {
    min-height: 360px;
    font-size: 13px;
    tab-size: 2;
  }

  .drop-zone.drag-over .editor-area {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .tree-panel {
    min-height: 360px;
    max-height: 480px;
    overflow: auto;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 10px 12px;
  }

  .mini-seg button {
    padding: 3px 8px;
    font-size: 11.5px;
  }

  .badge-info {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .error-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .stats-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 12px;
  }
</style>

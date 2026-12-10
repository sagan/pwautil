<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { t } from '../../lib/i18n/i18n.svelte';
  import { formatBytes } from '../../lib/utils/clipboard';
  import {
    convertData,
    type DataFormat,
    type FormatMode,
    type IndentOption,
    type InputFormatOption,
  } from '../../lib/formats';
  import TreeView from './TreeView.svelte';

  const FORMATS: { id: DataFormat; label: string; ext: string; mime: string }[] = [
    { id: 'json', label: 'JSON', ext: 'json', mime: 'application/json' },
    { id: 'yaml', label: 'YAML', ext: 'yaml', mime: 'application/yaml' },
    { id: 'toml', label: 'TOML', ext: 'toml', mime: 'application/toml' },
    { id: 'xml', label: 'XML', ext: 'xml', mime: 'application/xml' },
    { id: 'csv', label: 'CSV', ext: 'csv', mime: 'text/csv' },
  ];

  const SAMPLES: Record<DataFormat, string> = {
    json: JSON.stringify(
      {
        name: 'PWAUtil',
        version: '2.0.0',
        offline: true,
        features: ['JSON', 'YAML', 'TOML', 'XML', 'CSV'],
        meta: { privacy: '100% local', author: 'browser' },
      },
      null,
      2
    ),
    yaml: `name: PWAUtil
version: "2.0.0"
offline: true
features:
  - JSON
  - YAML
  - TOML
meta:
  privacy: 100% local
  author: browser`,
    toml: `name = "PWAUtil"
version = "2.0.0"
offline = true
features = ["JSON", "YAML", "TOML"]

[meta]
privacy = "100% local"
author = "browser"`,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<app version="2.0.0">
  <name>PWAUtil</name>
  <offline>true</offline>
  <features>
    <item>JSON</item>
    <item>YAML</item>
    <item>XML</item>
  </features>
</app>`,
    csv: `id,name,role,active
1,Alice,Admin,true
2,"Bob, Jr.",Editor,true
3,Charlie,Viewer,false`,
  };

  const params = createToolParams({
    input: '',
    inputFormat: 'auto',
    targetFormat: 'json',
    mode: 'format',
    indent: '2',
    sortKeys: false,
    csvDelimiter: ',',
  });

  let viewMode = $state<'code' | 'tree'>('code');
  let dragOver = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  let safeInputFormat = $derived<InputFormatOption>(
    params.state.inputFormat === 'auto' || FORMATS.some((f) => f.id === params.state.inputFormat)
      ? (params.state.inputFormat as InputFormatOption)
      : 'auto'
  );

  let safeTargetFormat = $derived<DataFormat>(
    FORMATS.some((f) => f.id === params.state.targetFormat)
      ? (params.state.targetFormat as DataFormat)
      : 'json'
  );

  let safeMode = $derived<FormatMode>(params.state.mode === 'minify' ? 'minify' : 'format');
  let safeIndent = $derived<IndentOption>(
    params.state.indent === '4' || params.state.indent === 'tab' ? params.state.indent : '2'
  );
  let safeDelimiter = $derived<',' | ';' | '\t'>(
    params.state.csvDelimiter === ';' || params.state.csvDelimiter === '\t'
      ? params.state.csvDelimiter
      : ','
  );

  let supportsIndent = $derived(
    safeMode === 'format' &&
      (safeTargetFormat === 'json' || safeTargetFormat === 'yaml' || safeTargetFormat === 'xml')
  );

  let computed = $derived.by(() => {
    const res = convertData(params.state.input, safeInputFormat, safeTargetFormat, {
      mode: safeMode,
      indent: safeIndent,
      sortKeys: params.state.sortKeys,
      csvDelimiter: safeDelimiter,
    });
    const bytes = res.output ? new TextEncoder().encode(res.output).length : 0;
    return {
      ...res,
      size: formatBytes(bytes),
    };
  });

  $effect(() => {
    params.syncToUrl();
    if (computed.output && !computed.error) {
      const srcLabel = (computed.effectiveInputFormat ?? safeInputFormat).toUpperCase();
      const dstLabel = safeTargetFormat.toUpperCase();
      const actionLabel =
        srcLabel === dstLabel
          ? `${safeMode === 'minify' ? t('json.minify') : t('json.format')} ${dstLabel}`
          : `${srcLabel} → ${dstLabel}`;
      historyStore.recordDebounced('json-formatter', {
        summary: `${actionLabel} (${computed.size})`,
        inputPreview: params.state.input.trim(),
        outputPreview: computed.output,
        params: { ...params.state },
      });
    }
  });

  function formatLabel(fmt: DataFormat | null): string {
    return fmt ? fmt.toUpperCase() : '';
  }

  function swapFormatsAndContent() {
    const prevInputFmt = computed.effectiveInputFormat;
    if (computed.output && !computed.error) {
      params.state.input = computed.output;
      params.state.inputFormat = safeTargetFormat;
    }
    if (prevInputFmt) {
      params.state.targetFormat = prevInputFmt;
    }
  }

  function applyOutputToInput() {
    if (!computed.output || computed.error) return;
    params.state.input = computed.output;
    params.state.inputFormat = safeTargetFormat;
  }

  function loadSample(fmt: DataFormat) {
    params.state.inputFormat = 'auto';
    params.state.input = SAMPLES[fmt];
  }

  function handleFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        params.state.inputFormat = 'auto';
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

  function downloadOutput() {
    if (!computed.output) return;
    const meta = FORMATS.find((f) => f.id === safeTargetFormat) ?? FORMATS[0];
    const blob = new Blob([computed.output], { type: `${meta.mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `data.${meta.ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<div class="panel">
  <!-- Format Conversion Bar -->
  <div class="format-bar">
    <div class="format-group">
      <span class="field-label">{t('json.inputFormat')}</span>
      <div class="segmented" role="group" aria-label={t('json.inputFormat')}>
        <button
          type="button"
          class:active={safeInputFormat === 'auto'}
          onclick={() => (params.state.inputFormat = 'auto')}
        >
          {t('json.auto')}
        </button>
        {#each FORMATS as fmt}
          <button
            type="button"
            class:active={safeInputFormat === fmt.id}
            onclick={() => (params.state.inputFormat = fmt.id)}
          >
            {fmt.label}
          </button>
        {/each}
      </div>
    </div>

    <button
      type="button"
      class="btn btn-sm swap-btn"
      title={t('json.swap')}
      onclick={swapFormatsAndContent}
      disabled={!params.state.input.trim()}
    >
      ⇄ {t('json.swap')}
    </button>

    <div class="format-group">
      <span class="field-label">{t('json.targetFormat')}</span>
      <div class="segmented" role="group" aria-label={t('json.targetFormat')}>
        {#each FORMATS as fmt}
          <button
            type="button"
            class:active={safeTargetFormat === fmt.id}
            onclick={() => (params.state.targetFormat = fmt.id)}
          >
            {fmt.label}
          </button>
        {/each}
      </div>
    </div>
  </div>

  <!-- Options & Actions Toolbar -->
  <div class="toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={safeMode === 'format'}
        onclick={() => (params.state.mode = 'format')}
      >
        {t('json.format')}
      </button>
      <button
        type="button"
        class:active={safeMode === 'minify'}
        onclick={() => (params.state.mode = 'minify')}
      >
        {t('json.minify')}
      </button>
    </div>

    {#if supportsIndent}
      <select class="select" style="width:auto" bind:value={params.state.indent} aria-label={t('json.indent')}>
        <option value="2">{t('json.spaces2')}</option>
        <option value="4">{t('json.spaces4')}</option>
        <option value="tab">{t('json.tab')}</option>
      </select>
    {/if}

    {#if safeTargetFormat === 'csv'}
      <select
        class="select"
        style="width:auto"
        bind:value={params.state.csvDelimiter}
        aria-label={t('json.csvDelimiter')}
      >
        <option value=",">{t('json.delimComma')}</option>
        <option value=";">{t('json.delimSemicolon')}</option>
        <option value={'\t'}>{t('json.delimTab')}</option>
      </select>
    {/if}

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.sortKeys} />
      <span>{t('json.sortKeys')}</span>
    </label>

    <div class="toolbar-spacer"></div>

    <div class="sample-pills">
      <span class="field-label" style="margin-right:2px">{t('common.sample')}:</span>
      {#each FORMATS as fmt}
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => loadSample(fmt.id)}>
          {fmt.label}
        </button>
      {/each}
    </div>

    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>
      {t('common.clear')}
    </button>
  </div>

  <!-- Split Editor Workspace -->
  <div class="split-grid">
    <!-- Input Pane -->
    <div
      class="field-group drop-zone"
      class:drag-over={dragOver}
      role="region"
      aria-label={t('common.input')}
      ondragover={(e) => {
        e.preventDefault();
        dragOver = true;
      }}
      ondragleave={() => (dragOver = false)}
      ondrop={onDrop}
    >
      <div class="field-header">
        <div class="header-left">
          <span class="field-label">{t('common.input')}</span>
          {#if params.state.input.trim() && computed.effectiveInputFormat}
            <span class="badge badge-info">
              {safeInputFormat === 'auto'
                ? t('json.detectedAs', { format: formatLabel(computed.effectiveInputFormat) })
                : formatLabel(computed.effectiveInputFormat)}
            </span>
          {/if}
          {#if params.state.input.trim()}
            <span class="badge" class:badge-success={!computed.error} class:badge-danger={!!computed.error}>
              {computed.error ? t('common.invalid') : t('common.valid')}
            </span>
          {/if}
        </div>
        <div class="header-actions">
          <input
            bind:this={fileInputEl}
            type="file"
            accept=".json,.yaml,.yml,.toml,.xml,.csv,.txt"
            style="display:none"
            onchange={(e) => handleFile((e.currentTarget as HTMLInputElement).files?.[0])}
          />
          <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
            {t('json.upload')}
          </button>
        </div>
      </div>
      <textarea
        class="textarea mono editor-area"
        rows="16"
        spellcheck="false"
        placeholder={t('json.dropHint')}
        bind:value={params.state.input}
      ></textarea>
    </div>

    <!-- Output Pane -->
    <div class="field-group">
      <div class="field-header">
        <div class="header-left">
          <span class="field-label">{t('common.output')}</span>
          <span class="badge badge-neutral">{formatLabel(safeTargetFormat)}</span>
          {#if computed.parsedData !== undefined && !computed.error}
            <div class="segmented mini-seg">
              <button
                type="button"
                class:active={viewMode === 'code'}
                onclick={() => (viewMode = 'code')}
              >
                {t('json.viewCode')}
              </button>
              <button
                type="button"
                class:active={viewMode === 'tree'}
                onclick={() => (viewMode = 'tree')}
              >
                {t('json.viewTree')}
              </button>
            </div>
          {/if}
        </div>
        <div class="header-actions">
          <button
            type="button"
            class="btn btn-sm"
            disabled={!computed.output || !!computed.error}
            onclick={applyOutputToInput}
            title={t('json.applyToInput')}
          >
            ← {t('json.applyToInput')}
          </button>
          <CopyButton text={computed.output} />
          <button type="button" class="btn btn-sm" disabled={!computed.output} onclick={downloadOutput}>
            {t('common.download')}
          </button>
        </div>
      </div>

      {#if viewMode === 'tree' && computed.parsedData !== undefined && !computed.error}
        <div class="tree-panel">
          <TreeView value={computed.parsedData} />
        </div>
      {:else}
        <textarea
          class="textarea mono editor-area"
          rows="16"
          readonly
          spellcheck="false"
          value={computed.output}
        ></textarea>
      {/if}
    </div>
  </div>

  <!-- Diagnostics & Stats -->
  {#if computed.error}
    <div class="alert alert-error mono">
      <div class="error-row">
        {#if computed.errorLine}
          <span class="badge badge-danger">
            {t('json.errorAt', { line: computed.errorLine, col: computed.errorColumn ?? 1 })}
          </span>
        {/if}
        <span>{computed.error}</span>
      </div>
    </div>
  {:else}
    {#if computed.warnings.length > 0}
      <div class="alert alert-warning">
        <strong>{t('json.bestEffortTitle')}:</strong>
        <ul class="warning-list">
          {#each computed.warnings as w}
            <li>{w}</li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if computed.stats}
      <div class="alert alert-success stats-bar">
        <span>
          {t('json.stats', {
            keys: computed.stats.keys,
            depth: computed.stats.maxDepth,
            size: computed.size,
          })}
        </span>
        {#if computed.stats.rows !== undefined}
          <span>· {t('json.rows', { rows: computed.stats.rows })}</span>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .format-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    padding-bottom: 12px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }

  .format-group {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .swap-btn {
    margin-left: auto;
    margin-right: auto;
  }

  @media (max-width: 960px) {
    .swap-btn {
      margin-left: 0;
      margin-right: 0;
    }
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
    min-height: 340px;
    font-size: 13px;
    tab-size: 2;
  }

  .drop-zone.drag-over .editor-area {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .tree-panel {
    min-height: 340px;
    max-height: 460px;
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

  .badge-neutral {
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .alert-warning {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
    font-size: 12.5px;
  }

  .warning-list {
    margin: 4px 0 0 18px;
    padding: 0;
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

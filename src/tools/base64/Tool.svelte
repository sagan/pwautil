<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { t } from '../../lib/i18n/i18n.svelte';

  const params = createToolParams({
    input: '',
    mode: 'encode',
    urlSafe: false,
  });

  let fileDataUrl = $state('');
  let fileName = $state('');

  function encodeUtf8Base64(text: string, urlSafe: boolean): string {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    let b64 = btoa(binary);
    if (urlSafe) b64 = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    return b64;
  }

  function decodeUtf8Base64(b64: string): string {
    let normalized = b64.trim().replace(/-/g, '+').replace(/_/g, '/');
    while (normalized.length % 4 !== 0) normalized += '=';
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  let computed = $derived.by(() => {
    const input = params.state.input;
    if (!input) return { output: '', error: '' };
    try {
      const output =
        params.state.mode === 'encode'
          ? encodeUtf8Base64(input, params.state.urlSafe)
          : decodeUtf8Base64(input);
      return { output, error: '' };
    } catch (e) {
      return { output: '', error: e instanceof Error ? e.message : String(e) };
    }
  });

  $effect(() => {
    params.syncToUrl();
    if (computed.output && !computed.error) {
      historyStore.recordDebounced('base64', {
        summary: `Base64 ${params.state.mode === 'encode' ? t('base64.encode') : t('base64.decode')}`,
        inputPreview: params.state.input,
        outputPreview: computed.output,
        params: { ...params.state },
      });
    }
  });

  function swap() {
    if (!computed.output) return;
    params.state.input = computed.output;
    params.state.mode = params.state.mode === 'encode' ? 'decode' : 'encode';
  }

  function handleFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    fileName = file.name;
    const reader = new FileReader();
    reader.onload = () => {
      fileDataUrl = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }
</script>

<div class="panel">
  <div class="toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={params.state.mode === 'encode'}
        onclick={() => (params.state.mode = 'encode')}
      >
        {t('base64.encode')}
      </button>
      <button
        type="button"
        class:active={params.state.mode === 'decode'}
        onclick={() => (params.state.mode = 'decode')}
      >
        {t('base64.decode')}
      </button>
    </div>

    {#if params.state.mode === 'encode'}
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.urlSafe} />
        <span>{t('base64.urlSafe')}</span>
      </label>
    {/if}

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-sm" onclick={swap} disabled={!computed.output}>
      {t('common.swap')}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>
      {t('common.clear')}
    </button>
  </div>

  <div class="split-grid">
    <div class="field-group">
      <div class="field-header">
        <span class="field-label">{t('common.input')}</span>
      </div>
      <textarea
        class="textarea mono"
        rows="10"
        placeholder={params.state.mode === 'encode' ? 'Hello, PWAUtil! 你好世界' : 'SGVsbG8sIFBXQVV0aWwh'}
        bind:value={params.state.input}
      ></textarea>
    </div>

    <div class="field-group">
      <div class="field-header">
        <span class="field-label">{t('common.output')}</span>
        <CopyButton text={computed.output} />
      </div>
      <textarea class="textarea mono" rows="10" readonly value={computed.output}></textarea>
    </div>
  </div>

  {#if computed.error}
    <div class="alert alert-error mono">{computed.error}</div>
  {/if}

  <div class="file-box">
    <label class="file-drop">
      <span>{t('base64.dropFile')}</span>
      <input type="file" onchange={handleFile} />
    </label>
    {#if fileDataUrl}
      <div class="field-group" style="margin-top:10px">
        <div class="field-header">
          <span class="field-label">{fileName} ({fileDataUrl.length} chars)</span>
          <CopyButton text={fileDataUrl} />
        </div>
        <textarea class="textarea mono" rows="4" readonly value={fileDataUrl}></textarea>
      </div>
    {/if}
  </div>
</div>

<style>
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
    transition: border-color 0.15s, background 0.15s;
  }

  .file-drop:hover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .file-drop input {
    display: none;
  }
</style>

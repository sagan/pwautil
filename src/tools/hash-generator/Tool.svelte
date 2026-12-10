<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { t } from '../../lib/i18n/i18n.svelte';
  import { hmacMd5, md5 } from './md5';
  import { crc32Int } from './crc32';

  const ALGOS = ['CRC32 (Hex)', 'CRC32 (Integer)', 'MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const;

  const params = createToolParams({
    input: '',
    hmacKey: '',
    uppercase: false,
  });

  let hashes = $state<Record<string, string>>({});
  let error = $state('');
  let selectedFile = $state<{ name: string; size: number; bytes: Uint8Array<ArrayBuffer> } | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      selectedFile = {
        name: file.name,
        size: file.size,
        bytes: new Uint8Array(buf),
      };
      error = '';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  function clearFile() {
    selectedFile = null;
    if (fileInputEl) {
      fileInputEl.value = '';
    }
  }

  function clearAll() {
    clearFile();
    params.reset();
  }

  function useSample() {
    clearFile();
    params.state.input = 'Hello, PWAUtil!';
  }

  function bufToHex(buf: ArrayBuffer | Uint8Array, upper: boolean): string {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return upper ? hex.toUpperCase() : hex;
  }

  $effect(() => {
    const text = params.state.input;
    const file = selectedFile;
    const secret = params.state.hmacKey;
    const upper = params.state.uppercase;
    params.syncToUrl();

    let cancelled = false;
    (async () => {
      try {
        const enc = new TextEncoder();
        const data = file ? file.bytes : enc.encode(text);
        const secretBytes = secret ? enc.encode(secret) : null;
        const result: Record<string, string> = {};

        const crcVal = crc32Int(data);
        const crcHex = crcVal.toString(16).padStart(8, '0');

        for (const algo of ALGOS) {
          if (algo === 'CRC32 (Hex)') {
            result[algo] = upper ? crcHex.toUpperCase() : crcHex;
          } else if (algo === 'CRC32 (Integer)') {
            result[algo] = String(crcVal);
          } else if (algo === 'MD5') {
            result[algo] = bufToHex(
              secretBytes ? hmacMd5(secretBytes, data) : md5(data),
              upper
            );
          } else if (secretBytes) {
            const key = await crypto.subtle.importKey(
              'raw',
              secretBytes,
              { name: 'HMAC', hash: algo },
              false,
              ['sign']
            );
            const sig = await crypto.subtle.sign('HMAC', key, data);
            result[algo] = bufToHex(sig, upper);
          } else {
            const digest = await crypto.subtle.digest(algo, data);
            result[algo] = bufToHex(digest, upper);
          }
        }

        if (!cancelled) {
          hashes = result;
          error = '';
          if (file || text) {
            historyStore.recordDebounced('hash-generator', {
              summary: secret ? 'HMAC (SHA-256)' : 'Hash (SHA-256)',
              inputPreview: file ? `${file.name} (${formatBytes(file.size)})` : text,
              outputPreview: result['SHA-256'] ?? '',
              params: { ...params.state },
            });
          }
        }
      } catch (e) {
        if (!cancelled) {
          error = e instanceof Error ? e.message : String(e);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  });
</script>

<div class="panel">
  <div class="toolbar">
    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.uppercase} />
      <span>{t('hash.uppercase')}</span>
    </label>
    <div class="toolbar-spacer"></div>
    <button type="button" class="btn btn-sm" onclick={useSample}>
      {t('common.sample')}
    </button>
    <button type="button" class="btn btn-sm" onclick={clearAll}>
      {t('common.clear')}
    </button>
  </div>

  <div
    class="field-group"
    role="region"
    aria-label={t('common.input')}
    ondragover={(e) => e.preventDefault()}
    ondrop={(e) => {
      e.preventDefault();
      loadFile(e.dataTransfer?.files?.[0]);
    }}
  >
    <div class="field-header">
      <span class="field-label">{selectedFile ? t('hash.fileInput') : t('common.input')}</span>
      <input
        bind:this={fileInputEl}
        type="file"
        style="display: none"
        onchange={(e) => loadFile((e.currentTarget as HTMLInputElement).files?.[0])}
      />
      <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
        {t('hash.selectFile')}
      </button>
    </div>

    {#if selectedFile}
      <div class="file-card">
        <div class="file-info">
          <span class="file-name mono">{selectedFile.name}</span>
          <span class="badge">{formatBytes(selectedFile.size)}</span>
        </div>
        <button type="button" class="btn btn-sm" onclick={clearFile}>
          {t('hash.clearFile')}
        </button>
      </div>
    {:else}
      <textarea
        class="textarea mono"
        rows="5"
        style="min-height: 120px"
        placeholder={t('hash.placeholder')}
        bind:value={params.state.input}
      ></textarea>
    {/if}
  </div>

  <div class="field-group" style="margin-top: 12px">
    <span class="field-label">{t('hash.hmacKey')}</span>
    <input type="text" class="input mono" bind:value={params.state.hmacKey} placeholder="secret-key" />
  </div>

  {#if error}
    <div class="alert alert-error mono">{error}</div>
  {/if}

  <div class="hash-list">
    {#each ALGOS as algo}
      <div class="hash-row">
        <div class="hash-head">
          <span class="badge badge-primary">
            {params.state.hmacKey && !algo.startsWith('CRC32') ? `HMAC-${algo}` : algo}
          </span>
          <CopyButton text={hashes[algo] ?? ''} />
        </div>
        <div class="hash-val mono">{hashes[algo] || '—'}</div>
      </div>
    {/each}
  </div>
</div>

<style>
  .hash-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 16px;
  }

  .hash-row {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 10px 12px;
  }

  .hash-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
  }

  .hash-val {
    word-break: break-all;
    color: var(--text-secondary);
    font-size: 12.5px;
  }

  .file-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: var(--bg);
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
    padding: 12px 14px;
  }

  .file-info {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .file-name {
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>

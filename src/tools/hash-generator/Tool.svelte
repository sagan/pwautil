<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { t } from '../../lib/i18n/i18n.svelte';

  const ALGOS = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const;

  const params = createToolParams({
    input: '',
    hmacKey: '',
    uppercase: false,
  });

  let hashes = $state<Record<string, string>>({});
  let error = $state('');

  function bufToHex(buf: ArrayBuffer, upper: boolean): string {
    const bytes = new Uint8Array(buf);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return upper ? hex.toUpperCase() : hex;
  }

  $effect(() => {
    const text = params.state.input;
    const secret = params.state.hmacKey;
    const upper = params.state.uppercase;
    params.syncToUrl();

    if (!text) {
      hashes = {};
      error = '';
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const enc = new TextEncoder();
        const data = enc.encode(text);
        const result: Record<string, string> = {};

        for (const algo of ALGOS) {
          if (secret) {
            const key = await crypto.subtle.importKey(
              'raw',
              enc.encode(secret),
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
          historyStore.recordDebounced('hash-generator', {
            summary: secret ? 'HMAC (SHA-256)' : 'Hash (SHA-256)',
            inputPreview: text,
            outputPreview: result['SHA-256'] ?? '',
            params: { ...params.state },
          });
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
    <button type="button" class="btn btn-sm" onclick={() => (params.state.input = 'Hello, PWAUtil!')}>
      {t('common.sample')}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>
      {t('common.clear')}
    </button>
  </div>

  <div class="field-group">
    <span class="field-label">{t('common.input')}</span>
    <textarea
      class="textarea mono"
      rows="5"
      style="min-height: 120px"
      placeholder={t('hash.placeholder')}
      bind:value={params.state.input}
    ></textarea>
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
          <span class="badge badge-primary">{params.state.hmacKey ? `HMAC-${algo}` : algo}</span>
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
</style>

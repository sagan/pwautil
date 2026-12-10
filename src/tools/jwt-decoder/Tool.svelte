<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { i18n, t } from '../../lib/i18n/i18n.svelte';
  import { formatRelativeTime } from '../../lib/utils/clipboard';

  const SAMPLE_JWT =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMzQ1IiwibmFtZSI6IlBXQVV0aWwgVXNlciIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTczNTY4OTYwMCwiZXhwIjoxOTAwMDAwMDAwfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';

  const params = createToolParams({
    token: '',
  });

  function decodeBase64Url(part: string): string {
    let normalized = part.replace(/-/g, '+').replace(/_/g, '/');
    while (normalized.length % 4 !== 0) normalized += '=';
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  let decoded = $derived.by(() => {
    const raw = params.state.token.trim();
    if (!raw) return null;
    const parts = raw.split('.');
    if (parts.length < 2) {
      return { error: 'Invalid JWT format (expected header.payload.signature)' };
    }
    try {
      const header = JSON.parse(decodeBase64Url(parts[0])) as Record<string, unknown>;
      const payload = JSON.parse(decodeBase64Url(parts[1])) as Record<string, unknown>;
      const signature = parts[2] ?? '';
      const nowSec = Math.floor(Date.now() / 1000);
      const exp = typeof payload.exp === 'number' ? payload.exp : null;
      const iat = typeof payload.iat === 'number' ? payload.iat : null;
      const nbf = typeof payload.nbf === 'number' ? payload.nbf : null;
      return {
        error: '',
        headerJson: JSON.stringify(header, null, 2),
        payloadJson: JSON.stringify(payload, null, 2),
        signature,
        exp,
        iat,
        nbf,
        isExpired: exp !== null ? exp < nowSec : null,
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });

  $effect(() => {
    params.syncToUrl();
    if (decoded && !decoded.error && decoded.payloadJson) {
      historyStore.recordDebounced('jwt-decoder', {
        summary: `JWT (${decoded.isExpired === null ? 'Decoded' : decoded.isExpired ? t('jwt.expired') : t('jwt.active')})`,
        inputPreview: params.state.token.trim(),
        outputPreview: decoded.payloadJson,
        params: { ...params.state },
      });
    }
  });

  function fmtUnix(sec: number): string {
    const d = new Date(sec * 1000);
    return `${d.toLocaleString()} (${formatRelativeTime(sec * 1000, i18n.locale)})`;
  }
</script>

<div class="panel">
  <div class="toolbar">
    <span class="field-label">JWT Token</span>
    <div class="toolbar-spacer"></div>
    <button type="button" class="btn btn-sm" onclick={() => (params.state.token = SAMPLE_JWT)}>
      {t('common.sample')}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>
      {t('common.clear')}
    </button>
  </div>

  <textarea
    class="textarea mono"
    rows="4"
    style="min-height: 100px"
    placeholder={t('jwt.placeholder')}
    bind:value={params.state.token}
  ></textarea>

  {#if decoded?.error}
    <div class="alert alert-error mono">{decoded.error}</div>
  {:else if decoded && decoded.headerJson}
    {#if decoded.isExpired !== null || decoded.iat || decoded.nbf}
      <div class="claims-bar">
        {#if decoded.isExpired !== null}
          <span class="badge" class:badge-danger={decoded.isExpired} class:badge-success={!decoded.isExpired}>
            {decoded.isExpired ? t('jwt.expired') : t('jwt.active')}
          </span>
        {/if}
        {#if decoded.iat}
          <span class="claim-item"><strong>{t('jwt.issuedAt')}:</strong> {fmtUnix(decoded.iat)}</span>
        {/if}
        {#if decoded.exp}
          <span class="claim-item"><strong>{t('jwt.expiresAt')}:</strong> {fmtUnix(decoded.exp)}</span>
        {/if}
        {#if decoded.nbf}
          <span class="claim-item"><strong>{t('jwt.notBefore')}:</strong> {fmtUnix(decoded.nbf)}</span>
        {/if}
      </div>
    {/if}

    <div class="split-grid" style="margin-top: 14px">
      <div class="field-group">
        <div class="field-header">
          <span class="field-label">{t('jwt.header')}</span>
          <CopyButton text={decoded.headerJson} />
        </div>
        <textarea class="textarea mono" rows="8" readonly value={decoded.headerJson}></textarea>
      </div>

      <div class="field-group">
        <div class="field-header">
          <span class="field-label">{t('jwt.payload')}</span>
          <CopyButton text={decoded.payloadJson ?? ''} />
        </div>
        <textarea class="textarea mono" rows="8" readonly value={decoded.payloadJson}></textarea>
      </div>
    </div>

    {#if decoded.signature}
      <div class="field-group" style="margin-top: 12px">
        <div class="field-header">
          <span class="field-label">{t('jwt.signature')}</span>
          <CopyButton text={decoded.signature} />
        </div>
        <input class="input mono" readonly value={decoded.signature} />
      </div>
    {/if}
  {/if}
</div>

<style>
  .claims-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-top: 14px;
    padding: 10px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 12.5px;
  }

  .claim-item {
    color: var(--text-secondary);
  }
</style>

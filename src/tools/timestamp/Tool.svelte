<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { i18n, t } from '../../lib/i18n/i18n.svelte';
  import { formatRelativeTime } from '../../lib/utils/clipboard';

  const params = createToolParams({
    ts: '',
    unit: 'auto',
    dateStr: '',
  });

  let nowMs = $state(Date.now());

  $effect(() => {
    const id = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(id);
  });

  let tsResult = $derived.by(() => {
    const raw = params.state.ts.trim();
    if (!raw) return null;
    const num = Number(raw);
    if (!Number.isFinite(num)) return { error: 'Invalid number' };
    let ms = num;
    if (params.state.unit === 's' || (params.state.unit === 'auto' && Math.abs(num) < 1e11)) {
      ms = num * 1000;
    }
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return { error: 'Out of range date' };
    return {
      error: '',
      local: d.toLocaleString(),
      utc: d.toUTCString(),
      iso: d.toISOString(),
      relative: formatRelativeTime(d.getTime(), i18n.locale),
      sec: Math.floor(d.getTime() / 1000),
      ms: d.getTime(),
    };
  });

  let dateResult = $derived.by(() => {
    const raw = params.state.dateStr.trim();
    if (!raw) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return { error: 'Invalid date format' };
    return {
      error: '',
      sec: Math.floor(d.getTime() / 1000),
      ms: d.getTime(),
      iso: d.toISOString(),
    };
  });

  $effect(() => {
    params.syncToUrl();
    if (tsResult && !tsResult.error && tsResult.iso) {
      historyStore.recordDebounced('timestamp', {
        summary: `Timestamp ${params.state.ts}`,
        inputPreview: params.state.ts,
        outputPreview: tsResult.iso,
        params: { ...params.state },
      });
    }
  });

  function fillNow() {
    const now = new Date();
    params.state.ts = String(Math.floor(now.getTime() / 1000));
    params.state.dateStr = now.toISOString().slice(0, 19).replace('T', ' ');
  }
</script>

<div class="panel now-banner">
  <div>
    <div class="field-label">{t('ts.now')}</div>
    <div class="now-grid mono">
      <div class="now-item">
        <span>{t('ts.seconds')}: <strong>{Math.floor(nowMs / 1000)}</strong></span>
        <CopyButton text={String(Math.floor(nowMs / 1000))} />
      </div>
      <div class="now-item">
        <span>{t('ts.milliseconds')}: <strong>{nowMs}</strong></span>
        <CopyButton text={String(nowMs)} />
      </div>
    </div>
  </div>
  <button type="button" class="btn btn-primary btn-sm" onclick={fillNow}>
    {t('ts.useNow')}
  </button>
</div>

<div class="split-grid" style="margin-top: 14px">
  <div class="panel">
    <h3 class="card-title">{t('ts.toDate')}</h3>
    <div class="toolbar">
      <input
        type="text"
        class="input mono"
        style="flex:1"
        placeholder="1735689600"
        bind:value={params.state.ts}
      />
      <select class="select" style="width:auto" bind:value={params.state.unit}>
        <option value="auto">Auto</option>
        <option value="s">{t('ts.seconds')}</option>
        <option value="ms">{t('ts.milliseconds')}</option>
      </select>
    </div>

    {#if tsResult?.error}
      <div class="alert alert-error">{tsResult.error}</div>
    {:else if tsResult}
      <table class="kv-table mono">
        <tbody>
          <tr><th>{t('ts.localTime')}</th><td>{tsResult.local}</td></tr>
          <tr><th>{t('ts.utcTime')}</th><td>{tsResult.utc}</td></tr>
          <tr>
            <th>{t('ts.isoTime')}</th>
            <td class="cell-copy">
              <span>{tsResult.iso}</span>
              <CopyButton text={tsResult.iso ?? ''} />
            </td>
          </tr>
          <tr><th>{t('ts.relative')}</th><td>{tsResult.relative}</td></tr>
        </tbody>
      </table>
    {/if}
  </div>

  <div class="panel">
    <h3 class="card-title">{t('ts.toTimestamp')}</h3>
    <div class="toolbar">
      <input
        type="text"
        class="input mono"
        placeholder="2026-01-01 00:00:00 or ISO 8601"
        bind:value={params.state.dateStr}
      />
    </div>

    {#if dateResult?.error}
      <div class="alert alert-error">{dateResult.error}</div>
    {:else if dateResult}
      <table class="kv-table mono">
        <tbody>
          <tr>
            <th>{t('ts.seconds')}</th>
            <td class="cell-copy">
              <span>{dateResult.sec}</span>
              <CopyButton text={String(dateResult.sec)} />
            </td>
          </tr>
          <tr>
            <th>{t('ts.milliseconds')}</th>
            <td class="cell-copy">
              <span>{dateResult.ms}</span>
              <CopyButton text={String(dateResult.ms)} />
            </td>
          </tr>
          <tr><th>{t('ts.isoTime')}</th><td>{dateResult.iso}</td></tr>
        </tbody>
      </table>
    {/if}
  </div>
</div>

<style>
  .now-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .now-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 6px;
  }

  .now-item {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
  }

  .card-title {
    margin: 0 0 12px;
    font-size: 14px;
    font-weight: 600;
  }

  .cell-copy {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
</style>

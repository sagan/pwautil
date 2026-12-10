<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { t } from '../../lib/i18n/i18n.svelte';

  const PRESETS = [
    { label: 'Email', pattern: '[\\w.-]+@[\\w.-]+\\.[a-zA-Z]{2,}', flags: 'g' },
    { label: 'URL', pattern: 'https?:\\/\\/[\\w\\-._~:/?#[\\]@!$&\'()*+,;=%]+', flags: 'g' },
    { label: 'IPv4', pattern: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b', flags: 'g' },
    { label: 'Hex Color', pattern: '#(?:[0-9a-fA-F]{3}){1,2}\\b', flags: 'gi' },
    { label: 'Date (YYYY-MM-DD)', pattern: '\\d{4}-\\d{2}-\\d{2}', flags: 'g' },
  ];

  const params = createToolParams({
    pattern: '(\\w+)@([\\w.-]+)',
    flags: 'g',
    text: 'Contact us at hello@pwautil.app or support@example.com for more info.',
    replace: '',
  });

  const ALL_FLAGS = ['g', 'i', 'm', 's', 'u'] as const;

  function toggleFlag(flag: string) {
    if (params.state.flags.includes(flag)) {
      params.state.flags = params.state.flags.replace(flag, '');
    } else {
      params.state.flags = params.state.flags + flag;
    }
  }

  interface MatchInfo {
    match: string;
    index: number;
    groups: string[];
  }

  let analysis = $derived.by(() => {
    if (!params.state.pattern) {
      return { error: '', matches: [] as MatchInfo[], segments: [] as { text: string; hit: boolean }[], replaced: '' };
    }
    try {
      const re = new RegExp(params.state.pattern, params.state.flags);
      const text = params.state.text;
      const matches: MatchInfo[] = [];
      const segments: { text: string; hit: boolean }[] = [];

      if (params.state.flags.includes('g')) {
        let lastIndex = 0;
        let m: RegExpExecArray | null;
        let safety = 0;
        while ((m = re.exec(text)) !== null && safety < 500) {
          safety++;
          if (m.index > lastIndex) {
            segments.push({ text: text.slice(lastIndex, m.index), hit: false });
          }
          segments.push({ text: m[0], hit: true });
          matches.push({ match: m[0], index: m.index, groups: m.slice(1) });
          lastIndex = m.index + m[0].length;
          if (m[0].length === 0) re.lastIndex++;
        }
        if (lastIndex < text.length) {
          segments.push({ text: text.slice(lastIndex), hit: false });
        }
      } else {
        const m = re.exec(text);
        if (m) {
          if (m.index > 0) segments.push({ text: text.slice(0, m.index), hit: false });
          segments.push({ text: m[0], hit: true });
          if (m.index + m[0].length < text.length) {
            segments.push({ text: text.slice(m.index + m[0].length), hit: false });
          }
          matches.push({ match: m[0], index: m.index, groups: m.slice(1) });
        } else {
          segments.push({ text, hit: false });
        }
      }

      const replaced = params.state.replace !== '' ? text.replace(re, params.state.replace) : '';
      return { error: '', matches, segments, replaced };
    } catch (e) {
      return {
        error: e instanceof Error ? e.message : String(e),
        matches: [] as MatchInfo[],
        segments: [] as { text: string; hit: boolean }[],
        replaced: '',
      };
    }
  });

  $effect(() => {
    params.syncToUrl();
    if (!analysis.error && params.state.pattern && params.state.text) {
      historyStore.recordDebounced('regex-tester', {
        summary: `/${params.state.pattern}/${params.state.flags} (${analysis.matches.length} hits)`,
        inputPreview: `/${params.state.pattern}/${params.state.flags}`,
        outputPreview: analysis.matches.map((m) => m.match).join(', '),
        params: { ...params.state },
      });
    }
  });
</script>

<div class="panel">
  <div class="toolbar">
    <span class="field-label">{t('regex.presets')}:</span>
    {#each PRESETS as preset}
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => {
          params.state.pattern = preset.pattern;
          params.state.flags = preset.flags;
        }}
      >
        {preset.label}
      </button>
    {/each}
    <div class="toolbar-spacer"></div>
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>{t('common.reset')}</button>
  </div>

  <div class="regex-bar">
    <div class="regex-input-wrap">
      <span class="slash">/</span>
      <input
        type="text"
        class="regex-input mono"
        placeholder={t('regex.pattern')}
        bind:value={params.state.pattern}
      />
      <span class="slash">/</span>
    </div>
    <div class="flags-group">
      {#each ALL_FLAGS as f}
        <button
          type="button"
          class="flag-btn mono"
          class:active={params.state.flags.includes(f)}
          onclick={() => toggleFlag(f)}
        >
          {f}
        </button>
      {/each}
    </div>
  </div>

  {#if analysis.error}
    <div class="alert alert-error mono">{analysis.error}</div>
  {/if}

  <div class="split-grid" style="margin-top: 14px">
    <div class="field-group">
      <span class="field-label">{t('regex.testText')}</span>
      <textarea class="textarea mono" rows="8" bind:value={params.state.text}></textarea>
    </div>

    <div class="field-group">
      <div class="field-header">
        <span class="field-label">{t('regex.highlight')}</span>
        <span class="badge badge-primary">{t('regex.matches', { count: analysis.matches.length })}</span>
      </div>
      <div class="highlight-box mono">
        {#each analysis.segments as seg}
          {#if seg.hit}
            <mark>{seg.text}</mark>
          {:else}
            {seg.text}
          {/if}
        {/each}
      </div>
    </div>
  </div>

  <div class="field-group" style="margin-top: 14px">
    <span class="field-label">{t('regex.replaceWith')}</span>
    <input type="text" class="input mono" placeholder="$1 [at] $2" bind:value={params.state.replace} />
  </div>

  {#if params.state.replace !== '' && !analysis.error}
    <div class="field-group" style="margin-top: 10px">
      <div class="field-header">
        <span class="field-label">{t('regex.replacePreview')}</span>
        <CopyButton text={analysis.replaced} />
      </div>
      <textarea class="textarea mono" rows="4" style="min-height:90px" readonly value={analysis.replaced}></textarea>
    </div>
  {/if}

  {#if analysis.matches.length > 0}
    <div style="margin-top: 16px; overflow-x: auto;">
      <table class="kv-table mono">
        <thead>
          <tr>
            <th>#</th>
            <th>Match</th>
            <th>Index</th>
            <th>Groups</th>
          </tr>
        </thead>
        <tbody>
          {#each analysis.matches.slice(0, 50) as m, i}
            <tr>
              <td>{i + 1}</td>
              <td>{m.match}</td>
              <td>{m.index}</td>
              <td>{m.groups.length ? m.groups.map((g, gi) => `$${gi + 1}=${g ?? 'undefined'}`).join(', ') : '—'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .regex-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .regex-input-wrap {
    flex: 1;
    min-width: 220px;
    display: flex;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 0 10px;
  }

  .regex-input-wrap:focus-within {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .slash {
    color: var(--text-muted);
    font-weight: 700;
    font-family: var(--font-mono);
  }

  .regex-input {
    flex: 1;
    border: none;
    background: transparent;
    padding: 8px 6px;
    outline: none;
  }

  .flags-group {
    display: inline-flex;
    gap: 4px;
  }

  .flag-btn {
    width: 30px;
    height: 32px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    border-radius: var(--radius-sm);
    font-weight: 600;
    color: var(--text-muted);
  }

  .flag-btn.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .highlight-box {
    min-height: 220px;
    padding: 9px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.55;
  }

  .highlight-box mark {
    background: color-mix(in srgb, var(--primary) 28%, transparent);
    color: inherit;
    border-radius: 3px;
    padding: 0 2px;
    outline: 1px solid color-mix(in srgb, var(--primary) 50%, transparent);
  }
</style>

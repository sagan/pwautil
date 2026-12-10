<script lang="ts">
  import CopyButton from '../../lib/components/CopyButton.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { t } from '../../lib/i18n/i18n.svelte';

  const params = createToolParams({
    hex: '#2563eb',
  });

  function parseHex(raw: string): [number, number, number] | null {
    const clean = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(clean)) {
      return [
        parseInt(clean[0] + clean[0], 16),
        parseInt(clean[1] + clean[1], 16),
        parseInt(clean[2] + clean[2], 16),
      ];
    }
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
    }
    return null;
  }

  function rgbToHex(r: number, g: number, b: number): string {
    return (
      '#' +
      [r, g, b]
        .map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0'))
        .join('')
    );
  }

  function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
  }

  function relativeLuminance(r: number, g: number, b: number): number {
    const [rs, gs, bs] = [r, g, b].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
  }

  function contrastRatio(l1: number, l2: number): number {
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  let color = $derived.by(() => {
    const rgb = parseHex(params.state.hex) ?? [37, 99, 235];
    const [r, g, b] = rgb;
    const hex = rgbToHex(r, g, b);
    const [h, s, l] = rgbToHsl(r, g, b);
    const lum = relativeLuminance(r, g, b);
    const onWhite = contrastRatio(lum, 1);
    const onBlack = contrastRatio(lum, 0);

    const shades = [0.85, 0.65, 0.4, 0.2, 0, -0.2, -0.4, -0.6].map((factor) => {
      if (factor >= 0) {
        return rgbToHex(
          r + (255 - r) * factor,
          g + (255 - g) * factor,
          b + (255 - b) * factor
        );
      }
      const f = 1 + factor;
      return rgbToHex(r * f, g * f, b * f);
    });

    return {
      hex,
      rgbStr: `rgb(${r}, ${g}, ${b})`,
      hslStr: `hsl(${h}, ${s}%, ${l}%)`,
      onWhite: onWhite.toFixed(2),
      onBlack: onBlack.toFixed(2),
      passWhiteAA: onWhite >= 4.5,
      passBlackAA: onBlack >= 4.5,
      shades,
    };
  });

  $effect(() => {
    params.syncToUrl();
    if (parseHex(params.state.hex)) {
      historyStore.recordDebounced('color-converter', {
        summary: `Color ${color.hex}`,
        inputPreview: color.hex,
        outputPreview: `${color.rgbStr} / ${color.hslStr}`,
        params: { ...params.state },
      });
    }
  });
</script>

<div class="panel">
  <div class="color-top">
    <div class="swatch-preview" style="background: {color.hex}">
      <span style="color:#fff">{color.hex}</span>
      <span style="color:#000">{color.hex}</span>
    </div>

    <div class="color-controls">
      <div class="field-group">
        <span class="field-label">{t('color.pick')}</span>
        <div class="picker-row">
          <input
            type="color"
            class="color-picker"
            value={color.hex}
            oninput={(e) => (params.state.hex = (e.target as HTMLInputElement).value)}
          />
          <input type="text" class="input mono" bind:value={params.state.hex} placeholder="#2563eb" />
        </div>
      </div>

      <table class="kv-table mono" style="margin-top: 10px">
        <tbody>
          <tr>
            <th>HEX</th>
            <td class="row-copy"><span>{color.hex}</span><CopyButton text={color.hex} /></td>
          </tr>
          <tr>
            <th>RGB</th>
            <td class="row-copy"><span>{color.rgbStr}</span><CopyButton text={color.rgbStr} /></td>
          </tr>
          <tr>
            <th>HSL</th>
            <td class="row-copy"><span>{color.hslStr}</span><CopyButton text={color.hslStr} /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="contrast-section">
    <h3>{t('color.contrast')}</h3>
    <div class="contrast-grid">
      <div class="contrast-card" style="background:{color.hex}; color:#ffffff">
        <div>{t('color.onWhite')}</div>
        <strong class="mono">{color.onWhite}:1</strong>
        <span class="badge">{color.passWhiteAA ? 'WCAG AA ✓' : 'WCAG AA ✗'}</span>
      </div>
      <div class="contrast-card" style="background:{color.hex}; color:#000000">
        <div>{t('color.onBlack')}</div>
        <strong class="mono">{color.onBlack}:1</strong>
        <span class="badge">{color.passBlackAA ? 'WCAG AA ✓' : 'WCAG AA ✗'}</span>
      </div>
    </div>
  </div>

  <div class="shades-section">
    <h3>{t('color.shades')}</h3>
    <div class="shades-grid">
      {#each color.shades as shade}
        <button
          type="button"
          class="shade-chip"
          style="background:{shade}"
          onclick={() => (params.state.hex = shade)}
          title={shade}
        >
          <span class="mono">{shade}</span>
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .color-top {
    display: grid;
    grid-template-columns: 200px 1fr;
    gap: 16px;
  }

  @media (max-width: 680px) {
    .color-top {
      grid-template-columns: 1fr;
    }
  }

  .swatch-preview {
    min-height: 150px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-family: var(--font-mono);
    font-weight: 700;
  }

  .picker-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .color-picker {
    width: 44px;
    height: 36px;
    padding: 2px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    cursor: pointer;
  }

  .row-copy {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .contrast-section,
  .shades-section {
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
  }

  h3 {
    margin: 0 0 10px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .contrast-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  @media (max-width: 560px) {
    .contrast-grid {
      grid-template-columns: 1fr;
    }
  }

  .contrast-card {
    padding: 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
  }

  .shades-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
    gap: 8px;
  }

  .shade-chip {
    height: 60px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 6px;
  }

  .shade-chip span {
    background: rgba(15, 23, 42, 0.72);
    color: #fff;
    padding: 1px 5px;
    border-radius: 4px;
    font-size: 11px;
  }
</style>

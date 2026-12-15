<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    formatAllRepresentations,
    formatInTimeZoneIso,
    formatSqlInTimeZone,
    parseSmartDateTime,
    type ParseMode,
  } from "./datetime-parser";
  import { POPULAR_CITIES, getAllTimeZones, getLocalTimeZone } from "./world-clock";

  interface Props {
    input: string;
    mode: ParseMode;
    targetTz: string;
    onValidParse?: (summary: string, outputPreview: string) => void;
  }

  let {
    input = $bindable(""),
    mode = $bindable<ParseMode>("auto"),
    targetTz = $bindable(getLocalTimeZone()),
    onValidParse,
  }: Props = $props();

  const localTz = getLocalTimeZone();
  const allTimeZones = getAllTimeZones();

  let nowMs = $state(Date.now());
  let paused = $state(false);
  let showBatch = $state(false);
  let batchInput = $state("");
  let batchOutputFmt = $state<"iso" | "sql" | "local" | "unix-s" | "unix-ms">("iso");

  $effect(() => {
    if (paused) return;
    const id = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(id);
  });

  let parsed = $derived(parseSmartDateTime(input, mode));
  let formatted = $derived.by(() => {
    if (!parsed || parsed.error || Number.isNaN(parsed.date.getTime())) return null;
    return formatAllRepresentations(parsed.date, targetTz || localTz, i18n.locale);
  });

  $effect(() => {
    if (formatted && input.trim()) {
      onValidParse?.(`Parse ${input.trim().slice(0, 32)}`, formatted.isoUtc);
    }
  });

  function fillNow() {
    input = String(Math.floor(Date.now() / 1000));
    mode = "auto";
  }

  function onDateTimePick(e: Event) {
    const val = (e.currentTarget as HTMLInputElement).value;
    if (val) {
      input = val.replace("T", " ");
      mode = "auto";
    }
  }

  let pickerValue = $derived.by(() => {
    if (!parsed || parsed.error || Number.isNaN(parsed.date.getTime())) return "";
    const d = parsed.date;
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  });

  let batchOutput = $derived.by(() => {
    const lines = batchInput.split(/\r?\n/);
    const tz = targetTz || localTz;
    return lines
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return "";
        const res = parseSmartDateTime(trimmed, "auto");
        if (!res || res.error || Number.isNaN(res.date.getTime())) {
          return `[ERR] ${trimmed}`;
        }
        const d = res.date;
        if (batchOutputFmt === "iso") return formatInTimeZoneIso(d, tz);
        if (batchOutputFmt === "sql") return formatSqlInTimeZone(d, tz);
        if (batchOutputFmt === "unix-s") return String(Math.floor(d.getTime() / 1000));
        if (batchOutputFmt === "unix-ms") return String(d.getTime());
        return d.toLocaleString(i18n.locale, { timeZone: tz });
      })
      .join("\n");
  });

  const EXAMPLES = [
    { label: "now", value: "now" },
    { label: "1735689600", value: "1735689600" },
    { label: "ISO 8601", value: "2026-12-15T12:00:00Z" },
    { label: "0x67748580", value: "0x67748580" },
    { label: "2026年12月15日", value: "2026年12月15日 18时30分00秒" },
    { label: "+7d", value: "+7d" },
  ];
</script>

<div class="conv-root">
  <!-- Live Now Banner -->
  <div class="panel now-banner">
    <div>
      <div class="field-label">{t("ts.now")}</div>
      <div class="now-grid mono">
        <div class="now-item">
          <span>{t("ts.seconds")}: <strong>{Math.floor(nowMs / 1000)}</strong></span>
          <CopyButton text={String(Math.floor(nowMs / 1000))} />
        </div>
        <div class="now-item">
          <span>{t("ts.milliseconds")}: <strong>{nowMs}</strong></span>
          <CopyButton text={String(nowMs)} />
        </div>
        <div class="now-item">
          <span>ISO: <strong>{new Date(nowMs).toISOString()}</strong></span>
          <CopyButton text={new Date(nowMs).toISOString()} />
        </div>
      </div>
    </div>
    <div class="now-actions">
      <button type="button" class="btn btn-sm" onclick={() => (paused = !paused)}>
        {paused ? t("dt.timer.resume") : t("dt.timer.pause")}
      </button>
      <button type="button" class="btn btn-primary btn-sm" onclick={fillNow}>
        {t("ts.useNow")}
      </button>
    </div>
  </div>

  <!-- Universal Smart Parser -->
  <div class="panel">
    <div class="parser-head">
      <h3 class="card-title" style="margin: 0">{t("dt.conv.smartParser")}</h3>
      {#if parsed && !parsed.error && parsed.detectedFormat}
        <span class="badge badge-success">{t("dt.conv.detected")}: {parsed.detectedFormat}</span>
      {/if}
    </div>

    <div class="parser-controls">
      <input
        type="search"
        class="input mono parser-input"
        placeholder={t("dt.conv.inputPlaceholder")}
        bind:value={input}
      />

      <select class="select parser-select" bind:value={mode} aria-label="Parse Mode">
        <option value="auto">{t("dt.conv.modeAuto")}</option>
        <option value="unix-s">Unix {t("ts.seconds")}</option>
        <option value="unix-ms">Unix {t("ts.milliseconds")}</option>
        <option value="unix-us">Unix μs</option>
        <option value="unix-ns">Unix ns</option>
        <option value="excel">Excel Serial</option>
        <option value="cocoa">Apple Cocoa</option>
        <option value="filetime">Windows FILETIME</option>
        <option value="date">{t("dt.conv.modeDateStr")}</option>
      </select>

      <select class="select parser-select" bind:value={targetTz} aria-label="Target Timezone">
        <optgroup label={t("dt.conv.popularTz")}>
          <option value={localTz}>{t("dt.clock.localTime")} ({localTz})</option>
          {#each POPULAR_CITIES as c (c.timeZone)}
            {#if c.timeZone !== localTz}
              <option value={c.timeZone}>
                {c.flag} {i18n.locale === "zh-CN" ? c.cityZh : c.cityEn} ({c.timeZone})
              </option>
            {/if}
          {/each}
        </optgroup>
        <optgroup label={t("dt.conv.allTz")}>
          {#each allTimeZones as tz (tz)}
            <option value={tz}>{tz}</option>
          {/each}
        </optgroup>
      </select>
    </div>

    <div class="parser-subbar">
      <div class="examples-row">
        <span class="muted-label">{t("dt.conv.examples")}:</span>
        {#each EXAMPLES as ex (ex.value)}
          <button
            type="button"
            class="chip-btn mono"
            onclick={() => {
              input = ex.value;
              mode = "auto";
            }}
          >
            {ex.label}
          </button>
        {/each}
      </div>

      <label class="picker-inline">
        <span class="muted-label">{t("dt.conv.pickDate")}:</span>
        <input
          type="datetime-local"
          step="1"
          class="input picker-input mono"
          value={pickerValue}
          onchange={onDateTimePick}
        />
      </label>
    </div>

    {#if parsed?.error}
      <div class="alert alert-error">{parsed.error}</div>
    {:else if formatted}
      <div class="meta-badges">
        <span class="badge">{t("dt.cal.dayOfYear", { d: formatted.dayOfYear, total: formatted.daysInYear })}</span>
        <span class="badge">ISO W{formatted.isoWeek}</span>
        <span class="badge">Q{formatted.quarter}</span>
        <span class="badge">{formatted.isLeap ? t("dt.conv.leapYear") : t("dt.conv.commonYear")}</span>
        <span class="badge badge-primary">{formatted.relative}</span>
      </div>

      <div class="split-grid" style="margin-top: 12px">
        <table class="kv-table mono">
          <tbody>
            <tr>
              <th>{t("ts.localTime")}</th>
              <td class="cell-copy">
                <span>{formatted.localFormatted}</span>
                <CopyButton text={formatted.localFormatted} />
              </td>
            </tr>
            <tr>
              <th>{targetTz} ({formatted.targetTzOffset})</th>
              <td class="cell-copy">
                <span>{formatted.targetTzFormatted}</span>
                <CopyButton text={formatted.targetTzFormatted} />
              </td>
            </tr>
            <tr>
              <th>ISO 8601 (TZ)</th>
              <td class="cell-copy">
                <span>{formatted.isoTargetTz}</span>
                <CopyButton text={formatted.isoTargetTz} />
              </td>
            </tr>
            <tr>
              <th>ISO 8601 (UTC)</th>
              <td class="cell-copy">
                <span>{formatted.isoUtc}</span>
                <CopyButton text={formatted.isoUtc} />
              </td>
            </tr>
            <tr>
              <th>RFC 2822 / HTTP</th>
              <td class="cell-copy">
                <span>{formatted.rfc2822}</span>
                <CopyButton text={formatted.rfc2822} />
              </td>
            </tr>
            <tr>
              <th>SQL Datetime</th>
              <td class="cell-copy">
                <span>{formatted.sqlTargetTz}</span>
                <CopyButton text={formatted.sqlTargetTz} />
              </td>
            </tr>
            <tr>
              <th>{t("ts.relative")}</th>
              <td>{formatted.relative}</td>
            </tr>
          </tbody>
        </table>

        <table class="kv-table mono">
          <tbody>
            <tr>
              <th>Unix {t("ts.seconds")}</th>
              <td class="cell-copy">
                <span>{formatted.unixSec}</span>
                <CopyButton text={formatted.unixSec} />
              </td>
            </tr>
            <tr>
              <th>Unix {t("ts.milliseconds")}</th>
              <td class="cell-copy">
                <span>{formatted.unixMs}</span>
                <CopyButton text={formatted.unixMs} />
              </td>
            </tr>
            <tr>
              <th>Unix μs</th>
              <td class="cell-copy">
                <span>{formatted.unixUs}</span>
                <CopyButton text={formatted.unixUs} />
              </td>
            </tr>
            <tr>
              <th>Unix ns</th>
              <td class="cell-copy">
                <span>{formatted.unixNs}</span>
                <CopyButton text={formatted.unixNs} />
              </td>
            </tr>
            <tr>
              <th>Unix Hex</th>
              <td class="cell-copy">
                <span>{formatted.unixHex}</span>
                <CopyButton text={formatted.unixHex} />
              </td>
            </tr>
            <tr>
              <th>Excel Serial</th>
              <td class="cell-copy">
                <span>{formatted.excelSerial}</span>
                <CopyButton text={formatted.excelSerial} />
              </td>
            </tr>
            <tr>
              <th>Apple Cocoa / FILETIME</th>
              <td class="cell-copy">
                <span title="Cocoa (s since 2001) / Windows FILETIME (100ns since 1601)">
                  {formatted.cocoaSec} / {formatted.filetime}
                </span>
                <CopyButton text={formatted.filetime} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    {:else}
      <div class="empty-hint">{t("dt.conv.emptyHint")}</div>
    {/if}
  </div>

  <!-- Batch Converter -->
  <div class="panel">
    <div class="batch-header">
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showBatch = !showBatch)}>
        {showBatch ? "▾" : "▸"} {t("dt.conv.batchTitle")}
      </button>
      {#if showBatch}
        <div class="batch-controls">
          <select class="select" style="width: auto; padding: 5px 8px; font-size: 12.5px" bind:value={batchOutputFmt}>
            <option value="iso">ISO 8601</option>
            <option value="sql">SQL Datetime</option>
            <option value="local">{t("ts.localTime")}</option>
            <option value="unix-s">Unix (s)</option>
            <option value="unix-ms">Unix (ms)</option>
          </select>
          <CopyButton text={batchOutput} />
        </div>
      {/if}
    </div>

    {#if showBatch}
      <div class="split-grid" style="margin-top: 10px">
        <div class="field-group">
          <span class="field-label">{t("dt.conv.batchInput")}</span>
          <textarea
            class="textarea mono"
            style="min-height: 140px"
            placeholder={"1735689600\n2026-12-15 08:30:00\n1765799491000"}
            bind:value={batchInput}
          ></textarea>
        </div>
        <div class="field-group">
          <span class="field-label">{t("dt.conv.batchOutput")}</span>
          <textarea class="textarea mono" style="min-height: 140px" readonly value={batchOutput}></textarea>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .conv-root {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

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
    font-size: 13px;
  }

  .now-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .parser-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }

  .card-title {
    font-size: 14.5px;
    font-weight: 600;
  }

  .parser-controls {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .parser-input {
    flex: 1 1 260px;
  }

  .parser-select {
    width: auto;
    max-width: 220px;
  }

  .parser-subbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 10px;
  }

  .examples-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .muted-label {
    font-size: 12px;
    color: var(--text-muted);
  }

  .chip-btn {
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    transition: border-color 0.15s, color 0.15s;
  }

  .chip-btn:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .picker-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .picker-input {
    width: auto;
    padding: 4px 8px;
    font-size: 12px;
  }

  .meta-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 12px;
  }

  .cell-copy {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .empty-hint {
    margin-top: 14px;
    padding: 18px;
    text-align: center;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
    font-size: 13px;
  }

  .batch-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .batch-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }
</style>

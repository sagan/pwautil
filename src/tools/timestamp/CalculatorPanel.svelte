<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { addBusinessDays, computeDateDiff } from "./datetime-parser";

  function toDatetimeLocal(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  const now = new Date();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes());

  // 1. Date Difference
  let diffStartStr = $state(toDatetimeLocal(now));
  let diffEndStr = $state(toDatetimeLocal(nextMonth));

  let diffResult = $derived.by(() => {
    const s = new Date(diffStartStr);
    const e = new Date(diffEndStr);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
    return computeDateDiff(s, e);
  });

  function swapDiffDates() {
    const tmp = diffStartStr;
    diffStartStr = diffEndStr;
    diffEndStr = tmp;
  }

  // 2. Date Add / Subtract
  let baseDateStr = $state(toDatetimeLocal(now));
  let addOp = $state<"add" | "sub">("add");
  let addMode = $state<"calendar" | "business">("calendar");
  let addYears = $state(0);
  let addMonths = $state(0);
  let addWeeks = $state(0);
  let addDays = $state(30);
  let addHours = $state(0);
  let addMinutes = $state(0);
  let addBusinessCount = $state(10);

  let addedDate = $derived.by(() => {
    const base = new Date(baseDateStr);
    if (Number.isNaN(base.getTime())) return null;
    const sign = addOp === "add" ? 1 : -1;
    if (addMode === "business") {
      return addBusinessDays(base, sign * Math.floor(Number(addBusinessCount) || 0));
    }
    const d = new Date(base.getTime());
    d.setFullYear(d.getFullYear() + sign * (Number(addYears) || 0));
    d.setMonth(d.getMonth() + sign * (Number(addMonths) || 0));
    d.setDate(d.getDate() + sign * ((Number(addWeeks) || 0) * 7 + (Number(addDays) || 0)));
    d.setHours(d.getHours() + sign * (Number(addHours) || 0));
    d.setMinutes(d.getMinutes() + sign * (Number(addMinutes) || 0));
    return d;
  });

  let addedFormatted = $derived.by(() => {
    if (!addedDate) return null;
    return {
      local: new Intl.DateTimeFormat(i18n.locale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        weekday: "long",
        hour12: false,
      }).format(addedDate),
      iso: addedDate.toISOString(),
      unixSec: String(Math.floor(addedDate.getTime() / 1000)),
    };
  });

  // 3. Duration Converter
  type DurUnit = "ms" | "s" | "min" | "h" | "d" | "w";
  const UNIT_MS: Record<DurUnit, number> = {
    ms: 1,
    s: 1000,
    min: 60000,
    h: 3600000,
    d: 86400000,
    w: 604800000,
  };

  let durValue = $state(86400);
  let durUnit = $state<DurUnit>("s");

  let durMs = $derived((Number(durValue) || 0) * UNIT_MS[durUnit]);

  let durBreakdown = $derived.by(() => {
    const abs = Math.abs(durMs);
    const days = Math.floor(abs / 86400000);
    const hours = Math.floor((abs % 86400000) / 3600000);
    const mins = Math.floor((abs % 3600000) / 60000);
    const secs = Math.floor((abs % 60000) / 1000);
    const ms = Math.round(abs % 1000);
    const parts: string[] = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (mins) parts.push(`${mins}m`);
    if (secs || parts.length === 0) parts.push(`${secs}s`);
    if (ms) parts.push(`${ms}ms`);
    return (durMs < 0 ? "-" : "") + parts.join(" ");
  });

  function fmtNum(n: number): string {
    if (!Number.isFinite(n)) return "0";
    if (Number.isInteger(n)) return n.toLocaleString();
    return Number(n.toFixed(4)).toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
</script>

<div class="calc-root">
  <!-- 1. Date Difference -->
  <div class="panel">
    <h3 class="card-title">{t("dt.calc.diffTitle")}</h3>
    <div class="diff-inputs">
      <label class="field-group" style="flex: 1; min-width: 200px">
        <span class="field-label">{t("dt.calc.startDate")}</span>
        <input type="datetime-local" class="input mono" bind:value={diffStartStr} />
      </label>
      <button type="button" class="btn btn-sm swap-btn" onclick={swapDiffDates} title="Swap">⇄</button>
      <label class="field-group" style="flex: 1; min-width: 200px">
        <span class="field-label">{t("dt.calc.endDate")}</span>
        <input type="datetime-local" class="input mono" bind:value={diffEndStr} />
      </label>
    </div>

    {#if diffResult}
      <div class="diff-summary">
        <span class="badge" class:badge-primary={!diffResult.isNegative} class:badge-warning={diffResult.isNegative}>
          {diffResult.isNegative ? t("dt.calc.earlier") : t("dt.calc.later")}
        </span>
        <strong class="mono diff-main-text">
          {t("dt.calc.ymdhms", {
            y: diffResult.years,
            mo: diffResult.months,
            d: diffResult.days,
            h: diffResult.hours,
            mi: diffResult.minutes,
          })}
        </strong>
      </div>

      <div class="stat-grid" style="margin-top: 12px">
        <div class="stat-card">
          <div class="stat-value">{diffResult.totalDays.toLocaleString()}</div>
          <div class="stat-label">{t("dt.calc.totalDays")}</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">{diffResult.totalWeeks}w {diffResult.remDaysAfterWeeks}d</div>
          <div class="stat-label">{t("dt.calc.weeksAndDays")}</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">{diffResult.workdays.toLocaleString()}</div>
          <div class="stat-label">{t("dt.calc.workdays")}</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">{diffResult.weekendDays.toLocaleString()}</div>
          <div class="stat-label">{t("dt.calc.weekends")}</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">{diffResult.totalHours.toLocaleString()}</div>
          <div class="stat-label">{t("dt.calc.totalHours")}</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">{diffResult.totalSeconds.toLocaleString()}</div>
          <div class="stat-label">{t("dt.calc.totalSeconds")}</div>
        </div>
      </div>
    {/if}
  </div>

  <!-- 2. Date Add / Subtract -->
  <div class="split-grid">
    <div class="panel">
      <div class="field-header" style="margin-bottom: 12px">
        <h3 class="card-title" style="margin: 0">{t("dt.calc.addSubTitle")}</h3>
        <div class="segmented">
          <button type="button" class:active={addMode === "calendar"} onclick={() => (addMode = "calendar")}>
            {t("dt.calc.calendarUnits")}
          </button>
          <button type="button" class:active={addMode === "business"} onclick={() => (addMode = "business")}>
            {t("dt.calc.businessDays")}
          </button>
        </div>
      </div>

      <div class="add-top-row">
        <label class="field-group" style="flex: 1">
          <span class="field-label">{t("dt.calc.baseDate")}</span>
          <input type="datetime-local" class="input mono" bind:value={baseDateStr} />
        </label>
        <div class="segmented" style="align-self: flex-end">
          <button type="button" class:active={addOp === "add"} onclick={() => (addOp = "add")}>
            + {t("dt.calc.add")}
          </button>
          <button type="button" class:active={addOp === "sub"} onclick={() => (addOp = "sub")}>
            − {t("dt.calc.subtract")}
          </button>
        </div>
      </div>

      {#if addMode === "calendar"}
        <div class="unit-inputs">
          <label class="unit-box">
            <span class="field-label">{t("dt.calc.years")}</span>
            <input type="number" class="input mono" bind:value={addYears} />
          </label>
          <label class="unit-box">
            <span class="field-label">{t("dt.calc.months")}</span>
            <input type="number" class="input mono" bind:value={addMonths} />
          </label>
          <label class="unit-box">
            <span class="field-label">{t("dt.calc.weeks")}</span>
            <input type="number" class="input mono" bind:value={addWeeks} />
          </label>
          <label class="unit-box">
            <span class="field-label">{t("dt.calc.days")}</span>
            <input type="number" class="input mono" bind:value={addDays} />
          </label>
          <label class="unit-box">
            <span class="field-label">{t("dt.timer.hours")}</span>
            <input type="number" class="input mono" bind:value={addHours} />
          </label>
          <label class="unit-box">
            <span class="field-label">{t("dt.timer.minutes")}</span>
            <input type="number" class="input mono" bind:value={addMinutes} />
          </label>
        </div>
      {:else}
        <div style="margin-top: 12px">
          <label class="field-group">
            <span class="field-label">{t("dt.calc.businessDaysCount")}</span>
            <input type="number" min="0" class="input mono" bind:value={addBusinessCount} />
          </label>
        </div>
      {/if}

      {#if addedFormatted}
        <div class="result-box">
          <div class="result-main">{addedFormatted.local}</div>
          <div class="result-sub mono">
            <span>ISO: {addedFormatted.iso}</span>
            <CopyButton text={addedFormatted.iso} />
          </div>
          <div class="result-sub mono">
            <span>Unix: {addedFormatted.unixSec}</span>
            <CopyButton text={addedFormatted.unixSec} />
          </div>
        </div>
      {/if}
    </div>

    <!-- 3. Duration Converter -->
    <div class="panel">
      <h3 class="card-title">{t("dt.calc.durationTitle")}</h3>
      <div class="toolbar">
        <input type="number" class="input mono" style="flex: 1" bind:value={durValue} />
        <select class="select" style="width: auto" bind:value={durUnit}>
          <option value="ms">ms</option>
          <option value="s">{t("ts.seconds")}</option>
          <option value="min">{t("dt.timer.minutes")}</option>
          <option value="h">{t("dt.timer.hours")}</option>
          <option value="d">{t("dt.calc.days")}</option>
          <option value="w">{t("dt.calc.weeks")}</option>
        </select>
      </div>

      <div class="diff-summary" style="margin-bottom: 10px">
        <span class="badge badge-primary">{t("dt.calc.humanReadable")}</span>
        <strong class="mono">{durBreakdown}</strong>
      </div>

      <table class="kv-table mono">
        <tbody>
          <tr>
            <th>{t("ts.milliseconds")}</th>
            <td class="cell-copy"><span>{fmtNum(durMs)}</span><CopyButton text={String(durMs)} /></td>
          </tr>
          <tr>
            <th>{t("ts.seconds")}</th>
            <td class="cell-copy"><span>{fmtNum(durMs / 1000)}</span><CopyButton text={String(durMs / 1000)} /></td>
          </tr>
          <tr>
            <th>{t("dt.timer.minutes")}</th>
            <td class="cell-copy"><span>{fmtNum(durMs / 60000)}</span><CopyButton text={String(durMs / 60000)} /></td>
          </tr>
          <tr>
            <th>{t("dt.timer.hours")}</th>
            <td class="cell-copy"><span>{fmtNum(durMs / 3600000)}</span><CopyButton text={String(durMs / 3600000)} /></td>
          </tr>
          <tr>
            <th>{t("dt.calc.days")}</th>
            <td class="cell-copy"><span>{fmtNum(durMs / 86400000)}</span><CopyButton text={String(durMs / 86400000)} /></td>
          </tr>
          <tr>
            <th>{t("dt.calc.weeks")}</th>
            <td class="cell-copy"><span>{fmtNum(durMs / 604800000)}</span><CopyButton text={String(durMs / 604800000)} /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</div>

<style>
  .calc-root {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .card-title {
    margin: 0 0 12px;
    font-size: 14.5px;
    font-weight: 600;
  }

  .diff-inputs {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 10px;
  }

  .swap-btn {
    height: 36px;
    padding: 0 12px;
  }

  .diff-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 14px;
    padding: 10px 12px;
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
  }

  .diff-main-text {
    font-size: 15px;
  }

  .add-top-row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: flex-end;
  }

  .unit-inputs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    margin-top: 12px;
  }

  .unit-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .result-box {
    margin-top: 14px;
    padding: 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--primary);
    background: var(--primary-soft);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .result-main {
    font-size: 15.5px;
    font-weight: 700;
    color: var(--text);
  }

  .result-sub {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .cell-copy {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
</style>

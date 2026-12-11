<script lang="ts">
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  const SAMPLE_A = `name: pwautil
version: 0.1.0
framework: svelte
offline: false
theme: light`;

  const SAMPLE_B = `name: pwautil
version: 1.0.0
framework: svelte 5
offline: true
pwa: enabled
theme: system`;

  const params = createToolParams({
    left: "",
    right: "",
    ignoreWhitespace: false,
  });

  type DiffLine = { type: "same" | "add" | "del"; text: string; oldLine?: number; newLine?: number };

  function computeLineDiff(aText: string, bText: string, ignoreWs: boolean): DiffLine[] {
    const a = aText.split("\n");
    const b = bText.split("\n");
    const norm = (s: string) => (ignoreWs ? s.trim() : s);

    const n = a.length;
    const m = b.length;
    // LCS dynamic programming table (kept fast for typical text comparisons)
    const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (norm(a[i]) === norm(b[j])) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    const result: DiffLine[] = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (norm(a[i]) === norm(b[j])) {
        result.push({ type: "same", text: b[j], oldLine: i + 1, newLine: j + 1 });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({ type: "del", text: a[i], oldLine: i + 1 });
        i++;
      } else {
        result.push({ type: "add", text: b[j], newLine: j + 1 });
        j++;
      }
    }
    while (i < n) {
      result.push({ type: "del", text: a[i], oldLine: i + 1 });
      i++;
    }
    while (j < m) {
      result.push({ type: "add", text: b[j], newLine: j + 1 });
      j++;
    }
    return result;
  }

  let diff = $derived.by(() => {
    if (!params.state.left && !params.state.right) {
      return { lines: [] as DiffLine[], added: 0, removed: 0, unchanged: 0 };
    }
    const lines = computeLineDiff(params.state.left, params.state.right, params.state.ignoreWhitespace);
    let added = 0;
    let removed = 0;
    let unchanged = 0;
    for (const l of lines) {
      if (l.type === "add") added++;
      else if (l.type === "del") removed++;
      else unchanged++;
    }
    return { lines, added, removed, unchanged };
  });

  $effect(() => {
    params.syncToUrl();
    if (params.state.left || params.state.right) {
      historyStore.recordDebounced("text-diff", {
        summary: `Diff (+${diff.added} / -${diff.removed})`,
        inputPreview: params.state.left,
        outputPreview: params.state.right,
        params: { ...params.state },
      });
    }
  });
</script>

<div class="panel">
  <div class="toolbar">
    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.ignoreWhitespace} />
      <span>{t("diff.ignoreWhitespace")}</span>
    </label>
    <div class="toolbar-spacer"></div>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        params.state.left = SAMPLE_A;
        params.state.right = SAMPLE_B;
      }}
    >
      {t("common.sample")}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>{t("common.clear")}</button>
  </div>

  <div class="split-grid">
    <div class="field-group">
      <span class="field-label">{t("diff.original")}</span>
      <textarea class="textarea mono" rows="8" bind:value={params.state.left}></textarea>
    </div>
    <div class="field-group">
      <span class="field-label">{t("diff.modified")}</span>
      <textarea class="textarea mono" rows="8" bind:value={params.state.right}></textarea>
    </div>
  </div>

  {#if diff.lines.length > 0}
    <div class="diff-stats">
      <span class="badge badge-success">{t("diff.added", { count: diff.added })}</span>
      <span class="badge badge-danger">{t("diff.removed", { count: diff.removed })}</span>
      <span class="badge">{t("diff.unchanged", { count: diff.unchanged })}</span>
      {#if diff.added === 0 && diff.removed === 0}
        <span class="badge badge-primary">{t("diff.identical")}</span>
      {/if}
    </div>

    <div class="diff-view mono">
      {#each diff.lines as line}
        <div class="diff-line" class:add={line.type === "add"} class:del={line.type === "del"}>
          <span class="ln">{line.oldLine ?? ""}</span>
          <span class="ln">{line.newLine ?? ""}</span>
          <span class="sign">{line.type === "add" ? "+" : line.type === "del" ? "-" : " "}</span>
          <span class="code">{line.text}</span>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .diff-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 16px 0 10px;
  }

  .diff-view {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow-x: auto;
    background: var(--bg);
    font-size: 12.5px;
  }

  .diff-line {
    display: grid;
    grid-template-columns: 40px 40px 20px 1fr;
    padding: 2px 8px;
    white-space: pre-wrap;
    word-break: break-all;
  }

  .diff-line.add {
    background: var(--success-soft);
    color: var(--success);
  }

  .diff-line.del {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .ln {
    color: var(--text-muted);
    user-select: none;
    text-align: right;
    padding-right: 8px;
    font-size: 11px;
  }

  .sign {
    font-weight: 700;
    user-select: none;
  }
</style>

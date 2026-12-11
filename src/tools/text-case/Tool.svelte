<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  const params = createToolParams({
    input: "",
  });

  let stats = $derived.by(() => {
    const s = params.state.input;
    const chars = s.length;
    const cjkMatches = s.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g);
    const cjk = cjkMatches ? cjkMatches.length : 0;
    const latinWords = s
      .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    const words = latinWords + cjk;
    const lines = s ? s.split(/\r?\n/).length : 0;
    const bytes = new TextEncoder().encode(s).length;
    // Rough LLM token estimate: ~1.3 tokens per CJK char + ~1.3 tokens per English word
    const tokens = Math.ceil(cjk * 1.4 + latinWords * 1.3);
    return { chars, words, cjk, lines, bytes, tokens };
  });

  function splitWords(text: string): string[] {
    return text
      .trim()
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_\-./]+/g, " ")
      .split(/\s+/)
      .filter(Boolean);
  }

  let cases = $derived.by(() => {
    const raw = params.state.input.trim();
    if (!raw) return [];
    const words = splitWords(raw);
    const lower = words.map((w) => w.toLowerCase());
    const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    return [
      { label: "camelCase", value: lower.map((w, i) => (i === 0 ? w : cap(w))).join("") },
      { label: "PascalCase", value: lower.map(cap).join("") },
      { label: "snake_case", value: lower.join("_") },
      { label: "kebab-case", value: lower.join("-") },
      { label: "CONSTANT_CASE", value: lower.join("_").toUpperCase() },
      { label: "Title Case", value: lower.map(cap).join(" ") },
      { label: "UPPERCASE", value: raw.toUpperCase() },
      { label: "lowercase", value: raw.toLowerCase() },
    ];
  });

  $effect(() => {
    params.syncToUrl();
    if (params.state.input.trim()) {
      historyStore.recordDebounced("text-case", {
        summary: `${stats.chars} chars / ${stats.words} words`,
        inputPreview: params.state.input,
        outputPreview: cases[0]?.value ?? "",
        params: { ...params.state },
      });
    }
  });

  function transformLines(fn: (lines: string[]) => string[]) {
    params.state.input = fn(params.state.input.split(/\r?\n/)).join("\n");
  }
</script>

<div class="panel">
  <div class="stat-grid" style="margin-bottom: 14px">
    <div class="stat-card">
      <div class="stat-value">{stats.chars}</div>
      <div class="stat-label">{t("text.chars")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.words}</div>
      <div class="stat-label">{t("text.words")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.cjk}</div>
      <div class="stat-label">{t("text.cjk")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.lines}</div>
      <div class="stat-label">{t("text.lines")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.bytes}</div>
      <div class="stat-label">{t("text.bytes")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">~{stats.tokens}</div>
      <div class="stat-label">{t("text.tokens")}</div>
    </div>
  </div>

  <div class="toolbar">
    <span class="field-label">{t("text.lineTools")}:</span>
    <button type="button" class="btn btn-sm" onclick={() => transformLines((ls) => Array.from(new Set(ls)))}>
      {t("text.dedupe")}
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => transformLines((ls) => [...ls].sort((a, b) => a.localeCompare(b)))}
    >
      {t("text.sortAsc")}
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => transformLines((ls) => [...ls].sort((a, b) => b.localeCompare(a)))}
    >
      {t("text.sortDesc")}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => transformLines((ls) => ls.map((l) => l.trim()))}>
      {t("text.trimLines")}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => transformLines((ls) => ls.filter((l) => l.trim() !== ""))}>
      {t("text.removeEmpty")}
    </button>
    <div class="toolbar-spacer"></div>
    <CopyButton text={params.state.input} />
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>{t("common.clear")}</button>
  </div>

  <textarea
    class="textarea mono"
    rows="7"
    placeholder="user_profile_settings or paste any text / list..."
    bind:value={params.state.input}></textarea>

  {#if cases.length > 0}
    <div class="cases-section">
      <div class="field-label" style="margin-bottom: 8px">{t("text.caseVariants")}</div>
      <div class="case-grid">
        {#each cases as c}
          <div class="case-card">
            <div class="case-head">
              <span class="badge">{c.label}</span>
              <CopyButton text={c.value} />
            </div>
            <div class="case-val mono">{c.value}</div>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .cases-section {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
  }

  .case-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 10px;
  }

  .case-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 10px 12px;
  }

  .case-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
  }

  .case-val {
    word-break: break-all;
    color: var(--text-secondary);
    font-size: 12.5px;
    max-height: 60px;
    overflow: hidden;
  }
</style>

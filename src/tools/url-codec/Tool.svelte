<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  const SAMPLE = "https://example.com/api/search?q=pwautil+%E5%B7%A5%E5%85%B7&lang=zh-CN&page=2#results";

  const params = createToolParams({
    input: "",
    mode: "decode",
    scope: "component",
  });

  let computed = $derived.by(() => {
    const raw = params.state.input;
    if (!raw) return { output: "", error: "" };
    try {
      let output = "";
      if (params.state.mode === "encode") {
        output = params.state.scope === "component" ? encodeURIComponent(raw) : encodeURI(raw);
      } else {
        output = params.state.scope === "component" ? decodeURIComponent(raw) : decodeURI(raw);
      }
      return { output, error: "" };
    } catch (e) {
      return { output: "", error: e instanceof Error ? e.message : String(e) };
    }
  });

  let parsedUrl = $derived.by(() => {
    const candidate = (params.state.mode === "decode" ? computed.output : params.state.input).trim();
    if (!candidate) return null;
    try {
      const u = new URL(candidate);
      const queryEntries: [string, string][] = [];
      u.searchParams.forEach((v, k) => queryEntries.push([k, v]));
      return {
        protocol: u.protocol,
        host: u.host,
        pathname: u.pathname,
        hash: u.hash,
        queryEntries,
      };
    } catch {
      return null;
    }
  });

  $effect(() => {
    params.syncToUrl();
    if (computed.output && !computed.error) {
      historyStore.recordDebounced("url-codec", {
        summary: `URL ${params.state.mode === "encode" ? t("url.encode") : t("url.decode")}`,
        inputPreview: params.state.input,
        outputPreview: computed.output,
        params: { ...params.state },
      });
    }
  });

  function swap() {
    if (!computed.output) return;
    params.state.input = computed.output;
    params.state.mode = params.state.mode === "encode" ? "decode" : "encode";
  }
</script>

<div class="panel">
  <div class="toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={params.state.mode === "encode"}
        onclick={() => (params.state.mode = "encode")}
      >
        {t("url.encode")}
      </button>
      <button
        type="button"
        class:active={params.state.mode === "decode"}
        onclick={() => (params.state.mode = "decode")}
      >
        {t("url.decode")}
      </button>
    </div>

    <select class="select" style="width:auto" bind:value={params.state.scope}>
      <option value="component">{t("url.component")}</option>
      <option value="full">{t("url.full")}</option>
    </select>

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-sm" onclick={() => (params.state.input = SAMPLE)}>
      {t("common.sample")}
    </button>
    <button type="button" class="btn btn-sm" onclick={swap} disabled={!computed.output}>
      {t("common.swap")}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>
      {t("common.clear")}
    </button>
  </div>

  <div class="split-grid">
    <div class="field-group">
      <div class="field-header"><span class="field-label">{t("common.input")}</span></div>
      <textarea class="textarea mono" rows="7" bind:value={params.state.input}></textarea>
    </div>
    <div class="field-group">
      <div class="field-header">
        <span class="field-label">{t("common.output")}</span>
        <CopyButton text={computed.output} />
      </div>
      <textarea class="textarea mono" rows="7" readonly value={computed.output}></textarea>
    </div>
  </div>

  {#if computed.error}
    <div class="alert alert-error mono">{computed.error}</div>
  {/if}

  {#if parsedUrl}
    <div class="parsed-section">
      <h3>{t("url.parsed")}</h3>
      <table class="kv-table mono">
        <tbody>
          <tr>
            <th>Protocol</th>
            <td>
              <div class="cell-copy">
                <span>{parsedUrl.protocol}</span>
                <CopyButton text={parsedUrl.protocol} variant="ghost" />
              </div>
            </td>
          </tr>
          <tr>
            <th>Host</th>
            <td>
              <div class="cell-copy">
                <span>{parsedUrl.host}</span>
                <CopyButton text={parsedUrl.host} variant="ghost" />
              </div>
            </td>
          </tr>
          <tr>
            <th>Pathname</th>
            <td>
              <div class="cell-copy">
                <span>{parsedUrl.pathname}</span>
                <CopyButton text={parsedUrl.pathname} variant="ghost" />
              </div>
            </td>
          </tr>
          {#if parsedUrl.hash}
            <tr>
              <th>Hash</th>
              <td>
                <div class="cell-copy">
                  <span>{parsedUrl.hash}</span>
                  <CopyButton text={parsedUrl.hash} variant="ghost" />
                </div>
              </td>
            </tr>
          {/if}
        </tbody>
      </table>

      {#if parsedUrl.queryEntries.length > 0}
        <h3 style="margin-top:16px">{t("url.queryParams")} ({parsedUrl.queryEntries.length})</h3>
        <table class="kv-table mono">
          <thead>
            <tr>
              <th>{t("url.key")}</th>
              <th>{t("url.value")}</th>
            </tr>
          </thead>
          <tbody>
            {#each parsedUrl.queryEntries as [k, v]}
              <tr>
                <td>
                  <div class="cell-copy">
                    <span>{k}</span>
                    <CopyButton text={k} variant="ghost" />
                  </div>
                </td>
                <td>
                  <div class="cell-copy">
                    <span>{v}</span>
                    <CopyButton text={v} variant="ghost" />
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>
  {/if}
</div>

<style>
  .parsed-section {
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
  }

  .parsed-section h3 {
    margin: 0 0 10px;
    font-size: 13px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .cell-copy {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .cell-copy :global(.btn) {
    flex-shrink: 0;
  }
</style>

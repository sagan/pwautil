<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import { formatMetadataAsText } from "./metadata-parser";
  import type { ExifEntry, ParsedImageMetadata } from "./types";

  interface Props {
    metadata: ParsedImageMetadata | null;
    loading: boolean;
    onclose: () => void;
  }

  let { metadata, loading, onclose }: Props = $props();

  type TabId = "overview" | "ai" | "exif" | "chunks" | "raw";
  let activeTab = $state<TabId>("overview");
  let copiedKey = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let expandedChunks = $state<Record<string, boolean>>({});

  // Auto-select AI tab if AI metadata is present and user hasn't explicitly picked another
  let lastFileKey = "";
  $effect(() => {
    const fileKey = metadata ? `${metadata.basic.relPath}:${metadata.basic.fileSize}` : "";
    if (fileKey && fileKey !== lastFileKey) {
      lastFileKey = fileKey;
      if (activeTab === "ai" && !metadata?.ai) activeTab = "overview";
      if (activeTab === "chunks" && (!metadata?.pngChunks || metadata.pngChunks.length === 0)) {
        activeTab = "overview";
      }
      if (activeTab === "exif" && (!metadata?.exif || metadata.exif.length === 0)) {
        activeTab = "overview";
      }
    }
  });

  async function doCopy(key: string, text: string) {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      copiedKey = key;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copiedKey = null;
      }, 1500);
    }
  }

  function formatDate(ts?: number): string {
    if (!ts) return "—";
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return "—";
    }
  }

  function groupExif(entries: ExifEntry[]): Array<{ group: string; label: string; items: ExifEntry[] }> {
    const order: Array<{ key: ExifEntry["group"]; label: string }> = [
      { key: "camera", label: t("iv.meta.groupCamera") },
      { key: "exposure", label: t("iv.meta.groupExposure") },
      { key: "datetime", label: t("iv.meta.groupDatetime") },
      { key: "image", label: t("iv.meta.groupImage") },
      { key: "gps", label: t("iv.meta.groupGps") },
      { key: "other", label: t("iv.meta.groupOther") },
    ];
    return order
      .map((g) => ({
        group: g.key,
        label: g.label,
        items: entries.filter((e) => e.group === g.key),
      }))
      .filter((g) => g.items.length > 0);
  }

  let exifGroups = $derived(metadata ? groupExif(metadata.exif) : []);
  let hasAi = $derived(Boolean(metadata?.ai));
  let hasExif = $derived((metadata?.exif.length ?? 0) > 0 || Boolean(metadata?.gps));
  let hasChunks = $derived((metadata?.pngChunks.length ?? 0) > 0);
  let hasRaw = $derived(Boolean(metadata?.xmpRaw) || (metadata?.comments.length ?? 0) > 0);
</script>

<aside class="meta-drawer" aria-label={t("iv.meta.title")}>
  <div class="meta-header">
    <div class="meta-title">
      <Icon name="info" size={16} />
      <span>{t("iv.meta.title")}</span>
    </div>
    <div class="meta-header-actions">
      {#if metadata}
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          title={t("iv.meta.copyAllText")}
          onclick={() => doCopy("all-text", formatMetadataAsText(metadata))}
        >
          <Icon name={copiedKey === "all-text" ? "check" : "copy"} size={14} />
          <span>{copiedKey === "all-text" ? t("common.copied") : t("iv.meta.copyAll")}</span>
        </button>
      {/if}
      <button type="button" class="btn btn-sm btn-ghost" onclick={onclose} aria-label={t("nav.close")}>
        <Icon name="x" size={16} />
      </button>
    </div>
  </div>

  {#if loading}
    <div class="meta-empty">
      <span>{t("iv.meta.parsing")}</span>
    </div>
  {:else if !metadata}
    <div class="meta-empty">
      <span>{t("iv.meta.noImage")}</span>
    </div>
  {:else}
    <div class="meta-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="meta-tab"
        class:active={activeTab === "overview"}
        aria-selected={activeTab === "overview"}
        onclick={() => (activeTab = "overview")}
      >
        {t("iv.meta.tabBasic")}
      </button>
      {#if hasAi}
        <button
          type="button"
          role="tab"
          class="meta-tab ai-tab"
          class:active={activeTab === "ai"}
          aria-selected={activeTab === "ai"}
          onclick={() => (activeTab = "ai")}
        >
          <Icon name="sparkles" size={13} />
          <span>AI ({metadata.ai?.tool})</span>
        </button>
      {/if}
      {#if hasExif}
        <button
          type="button"
          role="tab"
          class="meta-tab"
          class:active={activeTab === "exif"}
          aria-selected={activeTab === "exif"}
          onclick={() => (activeTab = "exif")}
        >
          EXIF ({metadata.exif.length})
        </button>
      {/if}
      {#if hasChunks}
        <button
          type="button"
          role="tab"
          class="meta-tab"
          class:active={activeTab === "chunks"}
          aria-selected={activeTab === "chunks"}
          onclick={() => (activeTab = "chunks")}
        >
          PNG ({metadata.pngChunks.length})
        </button>
      {/if}
      {#if hasRaw}
        <button
          type="button"
          role="tab"
          class="meta-tab"
          class:active={activeTab === "raw"}
          aria-selected={activeTab === "raw"}
          onclick={() => (activeTab = "raw")}
        >
          XMP / Raw
        </button>
      {/if}
    </div>

    <div class="meta-body">
      {#if activeTab === "overview"}
        <section class="meta-section">
          <div class="kv-list">
            <div class="kv-row">
              <span class="kv-key">{t("iv.meta.fileName")}</span>
              <span class="kv-val mono">{metadata.basic.fileName}</span>
              <button
                type="button"
                class="copy-mini"
                title={t("common.copy")}
                onclick={() => doCopy("fname", metadata.basic.fileName)}
              >
                <Icon name={copiedKey === "fname" ? "check" : "copy"} size={12} />
              </button>
            </div>
            {#if metadata.basic.relPath && metadata.basic.relPath !== metadata.basic.fileName}
              <div class="kv-row">
                <span class="kv-key">{t("iv.meta.path")}</span>
                <span class="kv-val mono">{metadata.basic.relPath}</span>
                <button
                  type="button"
                  class="copy-mini"
                  title={t("common.copy")}
                  onclick={() => doCopy("fpath", metadata.basic.relPath)}
                >
                  <Icon name={copiedKey === "fpath" ? "check" : "copy"} size={12} />
                </button>
              </div>
            {/if}
            <div class="kv-row">
              <span class="kv-key">{t("iv.meta.format")}</span>
              <span class="kv-val">{metadata.basic.format} ({metadata.basic.mimeType})</span>
            </div>
            {#if metadata.basic.width && metadata.basic.height}
              <div class="kv-row">
                <span class="kv-key">{t("iv.meta.dimensions")}</span>
                <span class="kv-val mono">
                  {metadata.basic.width} × {metadata.basic.height}
                  {#if metadata.basic.aspectRatio}
                    <span class="dim-sub">({metadata.basic.aspectRatio})</span>
                  {/if}
                </span>
                <button
                  type="button"
                  class="copy-mini"
                  title={t("common.copy")}
                  onclick={() =>
                    doCopy("dims", `${metadata.basic.width}x${metadata.basic.height}`)}
                >
                  <Icon name={copiedKey === "dims" ? "check" : "copy"} size={12} />
                </button>
              </div>
            {/if}
            {#if metadata.basic.megapixels}
              <div class="kv-row">
                <span class="kv-key">{t("iv.meta.megapixels")}</span>
                <span class="kv-val">{metadata.basic.megapixels}</span>
              </div>
            {/if}
            <div class="kv-row">
              <span class="kv-key">{t("iv.meta.fileSize")}</span>
              <span class="kv-val">{formatByteSize(metadata.basic.fileSize)}</span>
            </div>
            {#if metadata.basic.bitDepth}
              <div class="kv-row">
                <span class="kv-key">{t("iv.meta.bitDepth")}</span>
                <span class="kv-val">
                  {metadata.basic.bitDepth}-bit {metadata.basic.colorType ? `(${metadata.basic.colorType})` : ""}
                </span>
              </div>
            {/if}
            {#if metadata.basic.dpi}
              <div class="kv-row">
                <span class="kv-key">DPI</span>
                <span class="kv-val">{metadata.basic.dpi}</span>
              </div>
            {/if}
            {#if metadata.basic.lastModified}
              <div class="kv-row">
                <span class="kv-key">{t("iv.meta.modified")}</span>
                <span class="kv-val">{formatDate(metadata.basic.lastModified)}</span>
              </div>
            {/if}
          </div>
        </section>

        {#if hasAi}
          <section class="meta-section highlight-card">
            <div class="section-head">
              <span class="section-title">
                <Icon name="sparkles" size={14} />
                {t("iv.meta.aiDetected", { tool: metadata.ai?.tool ?? "AI" })}
              </span>
              <button
                type="button"
                class="btn btn-sm btn-primary"
                onclick={() => (activeTab = "ai")}
              >
                {t("iv.meta.viewDetails")}
              </button>
            </div>
            {#if metadata.ai?.positivePrompt}
              <p class="ai-preview">{metadata.ai.positivePrompt}</p>
            {/if}
          </section>
        {/if}

        {#if metadata.gps}
          <section class="meta-section">
            <div class="section-head">
              <span class="section-title">GPS</span>
              <button
                type="button"
                class="copy-mini"
                onclick={() => doCopy("gps", metadata.gps!.formatted)}
              >
                <Icon name={copiedKey === "gps" ? "check" : "copy"} size={12} />
              </button>
            </div>
            <div class="mono gps-text">{metadata.gps.formatted}</div>
          </section>
        {/if}

        {#if !hasAi && !hasExif && !hasChunks && !hasRaw}
          <div class="meta-hint">
            {t("iv.meta.noEmbedded")}
          </div>
        {/if}
      {:else if activeTab === "ai" && metadata.ai}
        {@const ai = metadata.ai}
        <section class="meta-section">
          <div class="ai-badge-row">
            <span class="badge-pill">
              <Icon name="sparkles" size={12} />
              {ai.tool}
            </span>
            {#if ai.model}
              <span class="model-name mono" title={ai.model}>{ai.model}</span>
            {/if}
          </div>

          {#if ai.positivePrompt}
            <div class="prompt-block">
              <div class="block-head">
                <span>{t("iv.meta.positivePrompt")}</span>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  onclick={() => doCopy("pos-prompt", ai.positivePrompt!)}
                >
                  <Icon name={copiedKey === "pos-prompt" ? "check" : "copy"} size={12} />
                  <span>{copiedKey === "pos-prompt" ? t("common.copied") : t("common.copy")}</span>
                </button>
              </div>
              <pre class="code-box">{ai.positivePrompt}</pre>
            </div>
          {/if}

          {#if ai.negativePrompt}
            <div class="prompt-block">
              <div class="block-head">
                <span>{t("iv.meta.negativePrompt")}</span>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  onclick={() => doCopy("neg-prompt", ai.negativePrompt!)}
                >
                  <Icon name={copiedKey === "neg-prompt" ? "check" : "copy"} size={12} />
                  <span>{copiedKey === "neg-prompt" ? t("common.copied") : t("common.copy")}</span>
                </button>
              </div>
              <pre class="code-box">{ai.negativePrompt}</pre>
            </div>
          {/if}

          <div class="kv-list">
            {#if ai.model}
              <div class="kv-row">
                <span class="kv-key">Model</span>
                <span class="kv-val mono">{ai.model}</span>
                <button type="button" class="copy-mini" onclick={() => doCopy("ai-model", ai.model!)}>
                  <Icon name={copiedKey === "ai-model" ? "check" : "copy"} size={12} />
                </button>
              </div>
            {/if}
            {#if ai.sampler}
              <div class="kv-row">
                <span class="kv-key">Sampler</span>
                <span class="kv-val mono">{ai.sampler}</span>
              </div>
            {/if}
            {#if ai.scheduler}
              <div class="kv-row">
                <span class="kv-key">Scheduler</span>
                <span class="kv-val mono">{ai.scheduler}</span>
              </div>
            {/if}
            {#if ai.steps}
              <div class="kv-row">
                <span class="kv-key">Steps</span>
                <span class="kv-val mono">{ai.steps}</span>
              </div>
            {/if}
            {#if ai.cfgScale}
              <div class="kv-row">
                <span class="kv-key">CFG</span>
                <span class="kv-val mono">{ai.cfgScale}</span>
              </div>
            {/if}
            {#if ai.seed}
              <div class="kv-row">
                <span class="kv-key">Seed</span>
                <span class="kv-val mono">{ai.seed}</span>
                <button type="button" class="copy-mini" onclick={() => doCopy("ai-seed", ai.seed!)}>
                  <Icon name={copiedKey === "ai-seed" ? "check" : "copy"} size={12} />
                </button>
              </div>
            {/if}
            {#if ai.size}
              <div class="kv-row">
                <span class="kv-key">Size</span>
                <span class="kv-val mono">{ai.size}</span>
              </div>
            {/if}
            {#if ai.loras && ai.loras.length > 0}
              <div class="kv-row">
                <span class="kv-key">LoRAs</span>
                <span class="kv-val mono">{ai.loras.join(", ")}</span>
              </div>
            {/if}
            {#if ai.extraParams}
              {#each Object.entries(ai.extraParams) as [k, v]}
                <div class="kv-row">
                  <span class="kv-key">{k}</span>
                  <span class="kv-val mono">{v}</span>
                </div>
              {/each}
            {/if}
          </div>

          {#if ai.comfyPromptJson}
            <div class="prompt-block">
              <div class="block-head">
                <span>ComfyUI Prompt JSON</span>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  onclick={() => doCopy("comfy-prompt", ai.comfyPromptJson!)}
                >
                  <Icon name={copiedKey === "comfy-prompt" ? "check" : "copy"} size={12} />
                  <span>{copiedKey === "comfy-prompt" ? t("common.copied") : t("common.copy")}</span>
                </button>
              </div>
              <pre class="code-box json-box">{ai.comfyPromptJson}</pre>
            </div>
          {/if}

          {#if ai.comfyWorkflowJson}
            <div class="prompt-block">
              <div class="block-head">
                <span>ComfyUI Workflow JSON</span>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  onclick={() => doCopy("comfy-workflow", ai.comfyWorkflowJson!)}
                >
                  <Icon name={copiedKey === "comfy-workflow" ? "check" : "copy"} size={12} />
                  <span>{copiedKey === "comfy-workflow" ? t("common.copied") : t("common.copy")}</span>
                </button>
              </div>
              <pre class="code-box json-box">{ai.comfyWorkflowJson}</pre>
            </div>
          {/if}
        </section>
      {:else if activeTab === "exif"}
        {#if metadata.gps}
          <section class="meta-section">
            <div class="section-head">
              <span class="section-title">GPS</span>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => doCopy("exif-gps", metadata.gps!.formatted)}
              >
                <Icon name={copiedKey === "exif-gps" ? "check" : "copy"} size={12} />
                <span>{copiedKey === "exif-gps" ? t("common.copied") : t("common.copy")}</span>
              </button>
            </div>
            <div class="mono gps-text">{metadata.gps.formatted}</div>
          </section>
        {/if}
        {#each exifGroups as grp}
          <section class="meta-section">
            <div class="section-head">
              <span class="section-title">{grp.label}</span>
            </div>
            <div class="kv-list">
              {#each grp.items as entry}
                <div class="kv-row">
                  <span class="kv-key">{entry.tagName}</span>
                  <span class="kv-val mono">{entry.value}</span>
                  <button
                    type="button"
                    class="copy-mini"
                    title={t("common.copy")}
                    onclick={() => doCopy(`exif-${entry.tagId}`, entry.value)}
                  >
                    <Icon name={copiedKey === `exif-${entry.tagId}` ? "check" : "copy"} size={12} />
                  </button>
                </div>
              {/each}
            </div>
          </section>
        {/each}
      {:else if activeTab === "chunks"}
        {#each metadata.pngChunks as chunk, idx}
          {@const chunkKey = `${chunk.type}-${chunk.keyword}-${idx}`}
          {@const content = chunk.prettyJson ?? chunk.text}
          {@const isLong = content.length > 480}
          {@const isExpanded = expandedChunks[chunkKey]}
          <section class="meta-section chunk-card">
            <div class="block-head">
              <div class="chunk-title">
                <span class="chunk-type">{chunk.type}</span>
                <span class="mono">{chunk.keyword}</span>
                {#if chunk.isJson}
                  <span class="chunk-json-badge">JSON</span>
                {/if}
              </div>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => doCopy(chunkKey, content)}
              >
                <Icon name={copiedKey === chunkKey ? "check" : "copy"} size={12} />
                <span>{copiedKey === chunkKey ? t("common.copied") : t("common.copy")}</span>
              </button>
            </div>
            <pre class="code-box" class:json-box={chunk.isJson}>{isLong && !isExpanded
                ? content.slice(0, 480) + "\n…"
                : content}</pre>
            {#if isLong}
              <button
                type="button"
                class="btn btn-sm btn-ghost expand-btn"
                onclick={() => (expandedChunks = { ...expandedChunks, [chunkKey]: !isExpanded })}
              >
                {isExpanded ? t("iv.meta.collapse") : t("iv.meta.expandAll")} ({content.length} chars)
              </button>
            {/if}
          </section>
        {/each}
      {:else if activeTab === "raw"}
        {#if metadata.comments.length > 0}
          <section class="meta-section">
            <div class="section-head">
              <span class="section-title">{t("iv.meta.comments")}</span>
            </div>
            {#each metadata.comments as comment, i}
              <pre class="code-box">{comment}</pre>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => doCopy(`cmt-${i}`, comment)}
              >
                <Icon name={copiedKey === `cmt-${i}` ? "check" : "copy"} size={12} />
                <span>{copiedKey === `cmt-${i}` ? t("common.copied") : t("common.copy")}</span>
              </button>
            {/each}
          </section>
        {/if}
        {#if metadata.xmpRaw}
          <section class="meta-section">
            <div class="block-head">
              <span class="section-title">XMP XML</span>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => doCopy("xmp", metadata.xmpRaw!)}
              >
                <Icon name={copiedKey === "xmp" ? "check" : "copy"} size={12} />
                <span>{copiedKey === "xmp" ? t("common.copied") : t("common.copy")}</span>
              </button>
            </div>
            <pre class="code-box json-box">{metadata.xmpRaw}</pre>
          </section>
        {/if}
      {/if}
    </div>
  {/if}
</aside>

<style>
  .meta-drawer {
    width: min(370px, 100%);
    height: 100%;
    background: var(--bg-elevated);
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    flex-shrink: 0;
  }

  .meta-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    gap: 8px;
  }

  .meta-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    font-size: 13px;
  }

  .meta-header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .meta-tabs {
    display: flex;
    gap: 4px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
    flex-shrink: 0;
  }

  .meta-tab {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 9px;
    font-size: 12px;
    font-weight: 500;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .meta-tab:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .meta-tab.active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: color-mix(in srgb, var(--primary) 30%, transparent);
  }

  .meta-body {
    flex: 1;
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .meta-empty {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    font-size: 13px;
    padding: 24px;
  }

  .meta-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .section-head,
  .block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .section-title {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .kv-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .kv-row {
    display: grid;
    grid-template-columns: 96px 1fr auto;
    align-items: start;
    gap: 8px;
    font-size: 12px;
    padding-bottom: 5px;
    border-bottom: 1px dashed var(--border);
  }

  .kv-key {
    color: var(--text-muted);
    word-break: break-word;
  }

  .kv-val {
    color: var(--text);
    word-break: break-word;
    user-select: text;
  }

  .dim-sub {
    color: var(--text-muted);
    margin-left: 4px;
  }

  .copy-mini {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px 4px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
  }

  .copy-mini:hover {
    background: var(--bg-subtle);
    color: var(--primary);
  }

  .highlight-card {
    padding: 10px;
    border-radius: var(--radius-md);
    background: var(--primary-soft);
    border: 1px solid color-mix(in srgb, var(--primary) 25%, transparent);
  }

  .ai-preview {
    margin: 0;
    font-size: 12px;
    color: var(--text-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .ai-badge-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .badge-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
  }

  .model-name {
    font-size: 11px;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 220px;
  }

  .prompt-block {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .code-box {
    margin: 0;
    padding: 8px 10px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: 11.5px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 240px;
    overflow: auto;
    user-select: text;
  }

  .json-box {
    max-height: 280px;
    white-space: pre;
    overflow-x: auto;
  }

  .chunk-card {
    padding: 8px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .chunk-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
  }

  .chunk-type {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-hover);
    color: var(--text-secondary);
  }

  .chunk-json-badge {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--primary-soft);
    color: var(--primary);
  }

  .expand-btn {
    align-self: flex-start;
  }

  .gps-text {
    font-size: 12px;
    padding: 6px 8px;
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
    user-select: text;
  }

  .meta-hint {
    font-size: 12px;
    color: var(--text-muted);
    text-align: center;
    padding: 12px;
  }

  .mono {
    font-family: var(--font-mono);
  }
</style>

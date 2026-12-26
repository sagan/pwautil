<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { i18n, t } from "../lib/i18n/i18n.svelte";
  import { router } from "../lib/router/router.svelte";
  import { getToolById } from "../lib/tools/registry";
  import { formatByteSize } from "../lib/storage/documents";
  import { OCR_LANGUAGES } from "../tools/ocr/ocr-languages";
  import { WHISPER_MODELS } from "../tools/speech-to-text/models";
  import {
    clearAllCachesAndReload,
    deleteRuntimeResource,
    downloadRuntimeResource,
    inspectAllResources,
    type CacheStorageOverview,
    type ResourceProgress,
    type RuntimeResourceItem,
    type RuntimeResourceStatus,
  } from "../lib/storage/runtime-resources";

  const TOOL_ORDER = ["media-tools", "document-converter", "ocr", "speech-to-text", "weiqi", "gomoku", "chess", "xiangqi", "shogi", "doushouqi", "text-input", "japanese-analyzer", "archive-tools", "image-editor", "word", "ip-lookup"] as const;

  let loading = $state(true);
  let resources = $state<RuntimeResourceItem[]>([]);
  let statuses = $state<Record<string, RuntimeResourceStatus>>({});
  let overview = $state<CacheStorageOverview | null>(null);

  let activeDownloads = $state<Record<string, ResourceProgress>>({});
  let batchRunning = $state(false);
  let batchCurrentIndex = $state(0);
  let batchTotalCount = $state(0);
  let batchCurrentName = $state("");
  let clearingAll = $state(false);
  let showExtraOcrLangs = $state(false);
  let showExtraWhisperModels = $state(false);
  let showBuckets = $state(false);

  let bannerMessage = $state("");
  let bannerError = $state("");

  const controllers = new Map<string, AbortController>();
  let batchController: AbortController | null = null;

  let isAnyDownloading = $derived(batchRunning || Object.keys(activeDownloads).length > 0);

  let requiredResources = $derived(resources.filter((r) => r.requiredForAll));

  let requiredCachedCount = $derived(
    requiredResources.filter((r) => statuses[r.id]?.cached).length,
  );

  let pendingRequiredResources = $derived(
    requiredResources.filter((r) => !statuses[r.id]?.cached && statuses[r.id]?.available !== false),
  );

  let pendingRequiredBytes = $derived(
    pendingRequiredResources.reduce((sum, r) => sum + r.estimatedBytes, 0),
  );

  let totalRuntimeCachedBytes = $derived(
    Object.values(statuses).reduce((sum, s) => sum + (s?.sizeBytes || 0), 0),
  );

  let extraOcrResources = $derived(
    resources.filter((r) => r.toolId === "ocr" && r.ocrLangId && r.ocrLangId !== "ch"),
  );

  let extraOcrCachedCount = $derived(
    extraOcrResources.filter((r) => statuses[r.id]?.cached).length,
  );

  let extraWhisperResources = $derived(
    resources.filter((r) => r.toolId === "speech-to-text" && r.whisperModelId && r.whisperModelId !== "whisper-base"),
  );

  let extraWhisperCachedCount = $derived(
    extraWhisperResources.filter((r) => statuses[r.id]?.cached).length,
  );

  let groupedTools = $derived.by(() => {
    const groups: { toolId: string; items: RuntimeResourceItem[] }[] = [];
    for (const toolId of TOOL_ORDER) {
      const items = resources.filter((r) => r.toolId === toolId);
      if (items.length > 0) {
        groups.push({ toolId, items });
      }
    }
    return groups;
  });

  function getResourceTitle(item: RuntimeResourceItem): string {
    if (item.ocrLangId) {
      const lang = OCR_LANGUAGES.find((l) => l.id === item.ocrLangId);
      if (lang) {
        return i18n.locale === "zh-CN" ? `${lang.zhName} (${lang.version})` : `${lang.enName} (${lang.version})`;
      }
    }
    if (item.whisperModelId) {
      const model = WHISPER_MODELS.find((m) => m.id === item.whisperModelId);
      if (model) return model.label;
    }
    return item.nameKey ? t(item.nameKey) : item.id;
  }

  function getResourceDesc(item: RuntimeResourceItem): string {
    if (item.ocrLangId) {
      const lang = OCR_LANGUAGES.find((l) => l.id === item.ocrLangId);
      if (lang) {
        return i18n.locale === "zh-CN" ? lang.coversZh : lang.coversEn;
      }
    }
    if (item.whisperModelId) {
      const model = WHISPER_MODELS.find((m) => m.id === item.whisperModelId);
      if (model) {
        return i18n.locale === "zh-CN" ? model.zhDesc : model.enDesc;
      }
    }
    return item.descKey ? t(item.descKey) : "";
  }

  function getSwLabel(ov: CacheStorageOverview | null): string {
    if (!ov) return "—";
    if (!ov.swSupported) return t("data.sw.unsupported");
    switch (ov.swState) {
      case "active":
        return t("data.sw.active");
      case "registered":
        return t("data.sw.registered");
      case "installing":
        return t("data.sw.installing");
      case "waiting":
        return t("data.sw.waiting");
      default:
        return t("data.sw.none");
    }
  }

  async function refreshStatus() {
    loading = true;
    try {
      const res = await inspectAllResources();
      resources = res.resources;
      statuses = res.statuses;
      overview = res.overview;
    } finally {
      loading = false;
    }
  }

  function setItemProgress(id: string, progress: ResourceProgress | null) {
    const next = { ...activeDownloads };
    if (progress) {
      next[id] = progress;
    } else {
      delete next[id];
    }
    activeDownloads = next;
  }

  async function handleDownloadItem(item: RuntimeResourceItem) {
    if (activeDownloads[item.id] || batchRunning || clearingAll) return;
    bannerError = "";
    bannerMessage = "";

    const ctrl = new AbortController();
    controllers.set(item.id, ctrl);
    setItemProgress(item.id, { loadedBytes: 0, totalBytes: item.estimatedBytes, percent: 0 });

    try {
      await downloadRuntimeResource(
        item.id,
        (progress) => {
          setItemProgress(item.id, progress);
        },
        ctrl.signal,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        const msg = err instanceof Error ? err.message : String(err);
        bannerError = `${getResourceTitle(item)}: ${msg}`;
      }
    } finally {
      controllers.delete(item.id);
      setItemProgress(item.id, null);
      await refreshStatus();
    }
  }

  function handleCancelItem(id: string) {
    controllers.get(id)?.abort();
  }

  async function handleDeleteItem(item: RuntimeResourceItem) {
    if (activeDownloads[item.id] || batchRunning || clearingAll) return;
    bannerError = "";
    bannerMessage = "";
    await deleteRuntimeResource(item.id);
    await refreshStatus();
  }

  async function handleDownloadAll() {
    if (batchRunning || clearingAll) return;
    const queue = pendingRequiredResources;
    if (queue.length === 0) return;

    bannerError = "";
    bannerMessage = "";
    batchRunning = true;
    batchCurrentIndex = 0;
    batchTotalCount = queue.length;
    batchController = new AbortController();

    const failures: string[] = [];
    let cancelled = false;

    try {
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        if (batchController.signal.aborted) {
          cancelled = true;
          break;
        }
        batchCurrentIndex = i + 1;
        batchCurrentName = getResourceTitle(item);
        setItemProgress(item.id, { loadedBytes: 0, totalBytes: item.estimatedBytes, percent: 0 });

        try {
          await downloadRuntimeResource(
            item.id,
            (progress) => {
              setItemProgress(item.id, progress);
            },
            batchController.signal,
          );
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            cancelled = true;
            setItemProgress(item.id, null);
            break;
          }
          failures.push(getResourceTitle(item));
        } finally {
          setItemProgress(item.id, null);
        }
      }
    } finally {
      batchRunning = false;
      batchCurrentName = "";
      batchController = null;
      await refreshStatus();
    }

    if (cancelled) {
      bannerMessage = t("data.batchCancelled");
    } else if (failures.length > 0) {
      bannerError = t("data.batchError", { errors: failures.join(", ") });
    } else {
      bannerMessage = t("data.batchDone");
    }
  }

  function handleCancelBatch() {
    batchController?.abort();
  }

  async function handleClearAll() {
    if (clearingAll) return;
    if (!confirm(t("data.clearAllConfirm"))) return;

    batchController?.abort();
    for (const ctrl of controllers.values()) {
      ctrl.abort();
    }
    controllers.clear();

    clearingAll = true;
    bannerError = "";
    bannerMessage = t("data.clearing");
    await clearAllCachesAndReload();
  }

  function openTool(e: MouseEvent, toolId: string) {
    e.preventDefault();
    router.navigate(`/tool/${toolId}`);
  }

  onMount(() => {
    void refreshStatus();
  });

  onDestroy(() => {
    batchController?.abort();
    for (const ctrl of controllers.values()) {
      ctrl.abort();
    }
    controllers.clear();
  });
</script>

<div class="data-page">
  <div class="page-header">
    <div>
      <h1>{t("data.title")}</h1>
      <p>{t("data.subtitle")}</p>
    </div>

    <div class="header-actions">
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={refreshStatus}
        disabled={loading || isAnyDownloading || clearingAll}
        title={t("data.refresh")}
      >
        <Icon name="refresh" size={14} />
        <span>{t("data.refresh")}</span>
      </button>

      {#if batchRunning}
        <button type="button" class="btn btn-sm" onclick={handleCancelBatch}>
          <Icon name="x" size={14} />
          <span>{t("data.cancelDownload")}</span>
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={handleDownloadAll}
          disabled={loading || isAnyDownloading || clearingAll || pendingRequiredResources.length === 0 || overview?.supported === false}
        >
          <Icon name="download" size={14} />
          {#if pendingRequiredResources.length === 0 && !loading}
            <span>{t("data.allRequiredCached")}</span>
          {:else if pendingRequiredBytes > 0}
            <span>{t("data.downloadAllWithSize", { size: formatByteSize(pendingRequiredBytes) })}</span>
          {:else}
            <span>{t("data.downloadAll")}</span>
          {/if}
        </button>
      {/if}

      <button
        type="button"
        class="btn btn-sm btn-danger"
        onclick={handleClearAll}
        disabled={clearingAll}
      >
        <Icon name="trash" size={14} />
        <span>{clearingAll ? t("data.clearing") : t("data.clearAll")}</span>
      </button>
    </div>
  </div>

  {#if overview && !overview.supported}
    <div class="alert alert-error">{t("data.cacheUnsupported")}</div>
  {/if}

  {#if batchRunning}
    {@const activeEntry = Object.values(activeDownloads)[0]}
    <div class="panel batch-banner">
      <div class="batch-head">
        <span class="batch-title">
          {t("data.batchProgress", {
            current: batchCurrentIndex,
            total: batchTotalCount,
            name: batchCurrentName,
          })}
        </span>
        <span class="mono batch-pct">
          {#if activeEntry}
            {activeEntry.percent}% · {formatByteSize(activeEntry.loadedBytes)} / {formatByteSize(activeEntry.totalBytes)}
          {/if}
        </span>
      </div>
      <div class="progress-track">
        <div
          class="progress-fill"
          style="width: {Math.round((((batchCurrentIndex - 1) + (activeEntry?.percent ?? 0) / 100) / Math.max(batchTotalCount, 1)) * 100)}%"
        ></div>
      </div>
    </div>
  {/if}

  {#if bannerError}
    <div class="alert alert-error banner-row">
      <span>{bannerError}</span>
      <button type="button" class="btn btn-ghost btn-sm" onclick={() => (bannerError = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  {#if bannerMessage}
    <div class="alert alert-success banner-row">
      <span>{bannerMessage}</span>
      <button type="button" class="btn btn-ghost btn-sm" onclick={() => (bannerMessage = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <div class="stat-grid overview-grid">
    <div class="stat-card">
      <div class="stat-value">{formatByteSize(totalRuntimeCachedBytes)}</div>
      <div class="stat-label">{t("data.stat.runtime")}</div>
      <div class="stat-sub">
        {t("data.stat.runtimeSub", { cached: requiredCachedCount, total: requiredResources.length })}
      </div>
    </div>

    <div class="stat-card">
      <div class="stat-value">{overview ? formatByteSize(overview.staticCacheBytes) : "—"}</div>
      <div class="stat-label">{t("data.stat.static")}</div>
      <div class="stat-sub">
        {t("data.stat.staticSub", { count: overview?.staticCacheEntries ?? 0 })}
      </div>
    </div>

    <div class="stat-card">
      <div class="stat-value">{overview ? formatByteSize(overview.totalCacheBytes) : "—"}</div>
      <div class="stat-label">{t("data.stat.total")}</div>
      <div class="stat-sub">
        {#if overview?.storageUsageBytes !== null && overview?.storageQuotaBytes}
          {t("data.stat.quota", {
            used: formatByteSize(overview.storageUsageBytes),
            quota: formatByteSize(overview.storageQuotaBytes),
          })}
        {:else}
          Cache Storage
        {/if}
      </div>
    </div>

    <div class="stat-card">
      <div class="stat-value sw-val">{getSwLabel(overview)}</div>
      <div class="stat-label">{t("data.stat.sw")}</div>
      <div class="stat-sub">
        {#if overview && overview.swActiveCount > 0}
          {overview.swActiveCount} SW
        {:else}
          PWA
        {/if}
      </div>
    </div>
  </div>

  {#if loading && resources.length === 0}
    <div class="panel loading-box">
      <span>{t("data.loading")}</span>
    </div>
  {:else}
    <div class="tool-groups">
      {#each groupedTools as group (group.toolId)}
        {@const tool = getToolById(group.toolId)}
        {@const groupCachedBytes = group.items.reduce((s, item) => s + (statuses[item.id]?.sizeBytes || 0), 0)}
        {@const primaryItems = group.toolId === "ocr"
          ? group.items.filter((i) => !i.ocrLangId || i.ocrLangId === "ch")
          : group.toolId === "speech-to-text"
            ? group.items.filter((i) => !i.whisperModelId || i.whisperModelId === "whisper-base")
            : group.items}

        <section class="panel tool-group">
          <div class="group-header">
            <div class="group-title-wrap">
              <span class="group-icon">
                <Icon name={tool?.icon ?? "hard-drive"} size={17} />
              </span>
              <div>
                <h2>{tool ? t(tool.nameKey) : group.toolId}</h2>
                {#if groupCachedBytes > 0}
                  <span class="group-size mono">{t("data.status.cached")} · {formatByteSize(groupCachedBytes)}</span>
                {:else}
                  <span class="group-size">{t("data.status.notCached")}</span>
                {/if}
              </div>
            </div>

            {#if tool}
              <a
                href="/tool/{tool.id}"
                class="btn btn-sm btn-ghost"
                onclick={(e) => openTool(e, tool.id)}
              >
                <span>{t("data.action.openTool")}</span>
                <Icon name="chevron-right" size={14} />
              </a>
            {/if}
          </div>

          <div class="resource-list">
            {#each primaryItems as item (item.id)}
              {@const st = statuses[item.id]}
              {@const prog = activeDownloads[item.id]}
              {@const isUnavailable = st?.available === false}
              <div class="resource-row">
                <div class="res-info">
                  <div class="res-title-line">
                    <span class="res-name">{getResourceTitle(item)}</span>
                    <span class="badge res-pill">{item.source === "cdn" ? t("data.source.cdn") : t("data.source.local")}</span>
                    {#if item.requiredForAll}
                      <span class="badge badge-primary res-pill">{t("data.badge.default")}</span>
                    {/if}
                  </div>
                  <div class="res-desc">{getResourceDesc(item)}</div>

                  {#if prog}
                    <div class="inline-progress">
                      <div class="progress-track">
                        <div class="progress-fill" style="width: {prog.percent}%"></div>
                      </div>
                      <span class="mono prog-text">
                        {t("data.status.downloading", { percent: prog.percent })}
                        · {formatByteSize(prog.loadedBytes)} / {formatByteSize(prog.totalBytes)}
                        {#if prog.currentFile}
                          · {prog.currentFile}
                        {/if}
                      </span>
                    </div>
                  {/if}
                </div>

                <div class="res-meta-actions">
                  <div class="res-status-col">
                    {#if st?.cached}
                      <span class="badge badge-success">
                        <Icon name="check" size={12} />
                        <span>{formatByteSize(st.sizeBytes)}</span>
                      </span>
                    {:else if isUnavailable}
                      <span class="badge">{t("data.status.prodOnly")}</span>
                    {:else if st?.cachedFiles && st.totalFiles && st.cachedFiles > 0}
                      <span class="badge badge-warning">
                        {t("data.status.partial", { cached: st.cachedFiles, total: st.totalFiles })}
                      </span>
                    {:else}
                      <span class="res-est mono">{t("data.estimated", { size: formatByteSize(item.estimatedBytes) })}</span>
                    {/if}
                  </div>

                  <div class="res-btns">
                    {#if prog}
                      <button
                        type="button"
                        class="btn btn-sm"
                        onclick={() => (batchRunning ? handleCancelBatch() : handleCancelItem(item.id))}
                      >
                        <Icon name="x" size={13} />
                        <span>{t("common.cancel")}</span>
                      </button>
                    {:else if st?.cached}
                      <button
                        type="button"
                        class="btn btn-sm btn-ghost danger-icon-btn"
                        onclick={() => handleDeleteItem(item)}
                        disabled={isAnyDownloading || clearingAll}
                        title={t("data.action.delete")}
                        aria-label={t("data.action.delete")}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        onclick={() => handleDownloadItem(item)}
                        disabled={isUnavailable || isAnyDownloading || clearingAll || overview?.supported === false}
                      >
                        <Icon name="download" size={13} />
                        <span>{t("data.action.download")}</span>
                      </button>
                    {/if}
                  </div>
                </div>
              </div>
            {/each}

            {#if group.toolId === "speech-to-text" && extraWhisperResources.length > 0}
              <div class="ocr-extra-wrap">
                <button
                  type="button"
                  class="btn btn-sm btn-ghost extra-toggle"
                  onclick={() => (showExtraWhisperModels = !showExtraWhisperModels)}
                >
                  <Icon name="chevron-down" size={14} class={showExtraWhisperModels ? "chev rotated" : "chev"} />
                  <span>
                    {showExtraWhisperModels
                      ? t("data.whisper.extraModelsHide")
                      : t("data.whisper.extraModelsShow", {
                          count: extraWhisperResources.length,
                          cached: extraWhisperCachedCount,
                        })}
                  </span>
                </button>

                {#if showExtraWhisperModels}
                  <div class="extra-list">
                    {#each extraWhisperResources as item (item.id)}
                      {@const st = statuses[item.id]}
                      {@const prog = activeDownloads[item.id]}
                      <div class="resource-row compact-row">
                        <div class="res-info">
                          <div class="res-title-line">
                            <span class="res-name">{getResourceTitle(item)}</span>
                          </div>
                          <div class="res-desc">{getResourceDesc(item)}</div>
                          {#if prog}
                            <div class="inline-progress">
                              <div class="progress-track">
                                <div class="progress-fill" style="width: {prog.percent}%"></div>
                              </div>
                              <span class="mono prog-text">
                                {t("data.status.downloading", { percent: prog.percent })}
                                · {formatByteSize(prog.loadedBytes)} / {formatByteSize(prog.totalBytes)}
                                {#if prog.currentFile}
                                  · {prog.currentFile}
                                {/if}
                              </span>
                            </div>
                          {/if}
                        </div>

                        <div class="res-meta-actions">
                          <div class="res-status-col">
                            {#if st?.cached}
                              <span class="badge badge-success">
                                <Icon name="check" size={12} />
                                <span>{formatByteSize(st.sizeBytes)}</span>
                              </span>
                            {:else}
                              <span class="res-est mono">{t("data.estimated", { size: formatByteSize(item.estimatedBytes) })}</span>
                            {/if}
                          </div>

                          <div class="res-btns">
                            {#if prog}
                              <button
                                type="button"
                                class="btn btn-sm"
                                onclick={() => handleCancelItem(item.id)}
                              >
                                <Icon name="x" size={13} />
                                <span>{t("common.cancel")}</span>
                              </button>
                            {:else if st?.cached}
                              <button
                                type="button"
                                class="btn btn-sm btn-ghost danger-icon-btn"
                                onclick={() => handleDeleteItem(item)}
                                disabled={isAnyDownloading || clearingAll}
                                title={t("data.action.delete")}
                                aria-label={t("data.action.delete")}
                              >
                                <Icon name="trash" size={14} />
                              </button>
                            {:else}
                              <button
                                type="button"
                                class="btn btn-sm"
                                onclick={() => handleDownloadItem(item)}
                                disabled={isAnyDownloading || clearingAll || overview?.supported === false}
                              >
                                <Icon name="download" size={13} />
                                <span>{t("data.action.download")}</span>
                              </button>
                            {/if}
                          </div>
                        </div>
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}

            {#if group.toolId === "ocr" && extraOcrResources.length > 0}
              <div class="ocr-extra-wrap">
                <button
                  type="button"
                  class="btn btn-sm btn-ghost extra-toggle"
                  onclick={() => (showExtraOcrLangs = !showExtraOcrLangs)}
                >
                  <Icon name="chevron-down" size={14} class={showExtraOcrLangs ? "chev rotated" : "chev"} />
                  <span>
                    {showExtraOcrLangs
                      ? t("data.ocr.extraLangsHide")
                      : t("data.ocr.extraLangsShow", {
                          count: extraOcrResources.length,
                          cached: extraOcrCachedCount,
                        })}
                  </span>
                </button>

                {#if showExtraOcrLangs}
                  <div class="extra-list">
                    {#each extraOcrResources as item (item.id)}
                      {@const st = statuses[item.id]}
                      {@const prog = activeDownloads[item.id]}
                      <div class="resource-row compact-row">
                        <div class="res-info">
                          <div class="res-title-line">
                            <span class="res-name">{getResourceTitle(item)}</span>
                          </div>
                          <div class="res-desc">{getResourceDesc(item)}</div>
                          {#if prog}
                            <div class="inline-progress">
                              <div class="progress-track">
                                <div class="progress-fill" style="width: {prog.percent}%"></div>
                              </div>
                              <span class="mono prog-text">
                                {t("data.status.downloading", { percent: prog.percent })}
                                · {formatByteSize(prog.loadedBytes)} / {formatByteSize(prog.totalBytes)}
                              </span>
                            </div>
                          {/if}
                        </div>

                        <div class="res-meta-actions">
                          <div class="res-status-col">
                            {#if st?.cached}
                              <span class="badge badge-success">
                                <Icon name="check" size={12} />
                                <span>{formatByteSize(st.sizeBytes)}</span>
                              </span>
                            {:else}
                              <span class="res-est mono">{t("data.estimated", { size: formatByteSize(item.estimatedBytes) })}</span>
                            {/if}
                          </div>

                          <div class="res-btns">
                            {#if prog}
                              <button
                                type="button"
                                class="btn btn-sm"
                                onclick={() => handleCancelItem(item.id)}
                              >
                                <Icon name="x" size={13} />
                                <span>{t("common.cancel")}</span>
                              </button>
                            {:else if st?.cached}
                              <button
                                type="button"
                                class="btn btn-sm btn-ghost danger-icon-btn"
                                onclick={() => handleDeleteItem(item)}
                                disabled={isAnyDownloading || clearingAll}
                                title={t("data.action.delete")}
                                aria-label={t("data.action.delete")}
                              >
                                <Icon name="trash" size={14} />
                              </button>
                            {:else}
                              <button
                                type="button"
                                class="btn btn-sm"
                                onclick={() => handleDownloadItem(item)}
                                disabled={isAnyDownloading || clearingAll || overview?.supported === false}
                              >
                                <Icon name="download" size={13} />
                                <span>{t("data.action.download")}</span>
                              </button>
                            {/if}
                          </div>
                        </div>
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        </section>
      {/each}
    </div>

    {#if overview && overview.supported}
      <section class="panel buckets-panel">
        <button
          type="button"
          class="buckets-toggle"
          onclick={() => (showBuckets = !showBuckets)}
        >
          <span class="buckets-title">
            <Icon name="hard-drive" size={15} />
            <span>{t("data.buckets.title")} ({overview.cacheBuckets.length})</span>
          </span>
          <Icon name="chevron-down" size={15} class={showBuckets ? "chev rotated" : "chev"} />
        </button>

        {#if showBuckets}
          {#if overview.cacheBuckets.length === 0}
            <div class="buckets-empty">{t("data.buckets.empty")}</div>
          {:else}
            <div class="buckets-table-wrap">
              <table class="kv-table">
                <tbody>
                  {#each overview.cacheBuckets as bucket (bucket.name)}
                    <tr>
                      <td class="mono bucket-name">{bucket.name}</td>
                      <td>
                        <span class="badge" class:badge-primary={bucket.kind === "runtime"}>
                          {bucket.kind === "runtime" ? t("data.buckets.kindRuntime") : t("data.buckets.kindStatic")}
                        </span>
                      </td>
                      <td class="mono">{t("data.buckets.entries", { count: bucket.entries })}</td>
                      <td class="mono bucket-size">{formatByteSize(bucket.sizeBytes)}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        {/if}
      </section>
    {/if}
  {/if}
</div>

<style>
  .data-page {
    max-width: 1040px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .page-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
  }

  .page-header h1 {
    margin: 0 0 4px;
    font-size: 20px;
  }

  .page-header p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
  }

  .header-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .overview-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .stat-sub {
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 3px;
  }

  .sw-val {
    font-size: 17px;
    font-family: var(--font-sans);
  }

  .batch-banner {
    display: flex;
    flex-direction: column;
    gap: 8px;
    border-color: color-mix(in srgb, var(--primary) 40%, var(--border));
    background: color-mix(in srgb, var(--primary-soft) 45%, var(--bg-elevated));
  }

  .batch-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .batch-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .batch-pct {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .banner-row {
    margin-top: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .loading-box {
    text-align: center;
    padding: 36px 16px;
    color: var(--text-muted);
    font-size: 13px;
  }

  .tool-groups {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .tool-group {
    padding: 14px 16px;
  }

  .group-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }

  .group-title-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .group-icon {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: var(--primary-soft);
    color: var(--primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .group-header h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.25;
  }

  .group-size {
    font-size: 12px;
    color: var(--text-muted);
  }

  .resource-list {
    display: flex;
    flex-direction: column;
  }

  .resource-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 12px 0;
    border-bottom: 1px solid var(--border);
  }

  .resource-row:last-child {
    border-bottom: none;
    padding-bottom: 2px;
  }

  .compact-row {
    padding: 9px 0;
  }

  .res-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .res-title-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .res-name {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
  }

  .res-pill {
    font-size: 11px;
    padding: 1px 6px;
  }

  .res-desc {
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.45;
  }

  .inline-progress {
    margin-top: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .progress-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.15s ease;
  }

  .prog-text {
    font-size: 11px;
    color: var(--text-muted);
  }

  .res-meta-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
  }

  .res-status-col {
    display: flex;
    align-items: center;
    justify-content: flex-end;
  }

  .res-est {
    font-size: 12px;
    color: var(--text-muted);
  }

  .res-btns {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .danger-icon-btn:hover:not(:disabled) {
    color: var(--danger);
    background: var(--danger-soft);
  }

  .ocr-extra-wrap {
    padding-top: 8px;
  }

  .extra-toggle {
    color: var(--text-secondary);
    padding-left: 4px;
  }

  .extra-toggle :global(.chev),
  .buckets-toggle :global(.chev) {
    transition: transform 0.15s ease;
  }

  .extra-toggle :global(.chev.rotated),
  .buckets-toggle :global(.chev.rotated) {
    transform: rotate(180deg);
  }

  .extra-list {
    margin-top: 6px;
    padding-left: 12px;
    border-left: 2px solid var(--border);
  }

  .buckets-panel {
    padding: 12px 16px;
  }

  .buckets-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: transparent;
    border: none;
    padding: 2px 0;
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 600;
  }

  .buckets-toggle:hover {
    color: var(--text);
  }

  .buckets-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .buckets-empty {
    padding: 14px 0 4px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .buckets-table-wrap {
    margin-top: 10px;
    overflow-x: auto;
  }

  .bucket-name {
    font-size: 12px;
    color: var(--text);
  }

  .bucket-size {
    text-align: right;
    white-space: nowrap;
  }

  @media (max-width: 780px) {
    .overview-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .resource-row {
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
    }

    .res-meta-actions {
      justify-content: space-between;
    }
  }
</style>

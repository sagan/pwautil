<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import { formatTimeMs } from "./media-files";
  import { triggerBlobDownload } from "./snapshot-utils";
  import type { SnapshotRecord } from "./types";

  interface Props {
    open: boolean;
    snapshots: SnapshotRecord[];
    onclose: () => void;
    ondelete: (id: string) => void;
    onclearall: () => void;
  }

  let { open, snapshots, onclose, ondelete, onclearall }: Props = $props();

  let previewId = $state<string | null>(null);
  let copiedId = $state<string | null>(null);
  let urlMap = new Map<string, string>();
  let thumbUrls = $state<Record<string, string>>({});

  let previewItem = $derived(snapshots.find((s) => s.id === previewId) ?? null);

  $effect(() => {
    const activeIds = new Set(snapshots.map((s) => s.id));
    let changed = false;

    for (const [id, url] of urlMap.entries()) {
      if (!activeIds.has(id)) {
        URL.revokeObjectURL(url);
        urlMap.delete(id);
        changed = true;
      }
    }

    for (const s of snapshots) {
      if (!urlMap.has(s.id)) {
        urlMap.set(s.id, URL.createObjectURL(s.blob));
        changed = true;
      }
    }

    if (changed) {
      thumbUrls = Object.fromEntries(urlMap.entries());
    }
  });

  onDestroy(() => {
    for (const url of urlMap.values()) {
      URL.revokeObjectURL(url);
    }
    urlMap.clear();
  });

  function handleDownload(snap: SnapshotRecord) {
    triggerBlobDownload(snap.blob, snap.fileName);
  }

  async function handleCopy(snap: SnapshotRecord) {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": snap.blob })]);
      copiedId = snap.id;
      setTimeout(() => {
        if (copiedId === snap.id) copiedId = null;
      }, 1800);
    } catch {
      // Clipboard write unavailable or denied
    }
  }

  function handleDownloadAll() {
    snapshots.forEach((snap, idx) => {
      setTimeout(() => {
        triggerBlobDownload(snap.blob, snap.fileName);
      }, idx * 180);
    });
  }

  function handleClearAll() {
    if (!snapshots.length) return;
    if (!window.confirm(t("mp.clearSnapshotsConfirm", { count: snapshots.length }))) {
      return;
    }
    previewId = null;
    onclearall();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === "Escape") {
      if (previewId) {
        previewId = null;
      } else {
        onclose();
      }
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="modal-backdrop" onclick={onclose}>
    <div class="modal-card" tabindex="0" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
      <div class="modal-header">
        <div class="modal-title-wrap">
          <Icon name="camera" size={18} />
          <h3>{t("mp.snapshotsTitle")}</h3>
          <span class="count-pill">{snapshots.length}</span>
        </div>
        <div class="modal-actions">
          {#if snapshots.length > 0}
            <button type="button" class="btn btn-sm" onclick={handleDownloadAll}>
              <Icon name="download" size={14} />
              <span>{t("mp.downloadAll")}</span>
            </button>
            <button type="button" class="btn btn-sm btn-danger-ghost" onclick={handleClearAll}>
              <Icon name="trash" size={14} />
              <span>{t("mp.clearSnapshots")}</span>
            </button>
          {/if}
          <button type="button" class="btn btn-sm btn-ghost" onclick={onclose} aria-label={t("nav.close")}>
            <Icon name="x" size={16} />
          </button>
        </div>
      </div>

      <div class="modal-body">
        {#if snapshots.length === 0}
          <div class="empty-box">
            <Icon name="camera" size={32} />
            <p>{t("mp.snapshotsEmpty")}</p>
            <small>{t("mp.snapshotsHint")}</small>
          </div>
        {:else}
          <div class="snap-grid">
            {#each snapshots as snap (snap.id)}
              <div class="snap-card">
                <button
                  type="button"
                  class="snap-thumb-btn"
                  onclick={() => (previewId = snap.id)}
                  title={t("mp.previewSnapshot")}
                >
                  {#if thumbUrls[snap.id]}
                    <img src={thumbUrls[snap.id]} alt={snap.fileName} loading="lazy" />
                  {/if}
                  <span class="snap-res-badge">{snap.width}×{snap.height}</span>
                  <span class="snap-time-badge">{formatTimeMs(snap.mediaTimeMs, true)}</span>
                </button>
                <div class="snap-meta">
                  <div class="snap-filename" title={snap.fileName}>{snap.fileName}</div>
                  <div class="snap-sub">
                    <span>{formatByteSize(snap.sizeBytes)}</span>
                    <span>·</span>
                    <span>{formatRelativeTime(snap.capturedAt, i18n.locale)}</span>
                  </div>
                </div>
                <div class="snap-card-actions">
                  <button type="button" class="btn btn-sm btn-primary" onclick={() => handleDownload(snap)}>
                    <Icon name="download" size={13} />
                    <span>PNG</span>
                  </button>
                  <button type="button" class="btn btn-sm" onclick={() => handleCopy(snap)} title={t("common.copy")}>
                    <Icon name={copiedId === snap.id ? "check" : "copy"} size={13} />
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost btn-del"
                    onclick={() => ondelete(snap.id)}
                    title={t("common.delete")}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if open && previewItem && thumbUrls[previewItem.id]}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="lightbox-backdrop" onclick={() => (previewId = null)}>
    <div class="lightbox-content" onclick={(e) => e.stopPropagation()}>
      <div class="lightbox-bar">
        <span class="lightbox-name" title={previewItem.fileName}>{previewItem.fileName}</span>
        <div class="lightbox-actions">
          <span class="lightbox-dim">{previewItem.width}×{previewItem.height}</span>
          <button type="button" class="btn btn-sm btn-primary" onclick={() => handleDownload(previewItem)}>
            <Icon name="download" size={14} />
            <span>{t("mp.downloadPng")}</span>
          </button>
          <button type="button" class="btn btn-sm" onclick={() => (previewId = null)}>
            <Icon name="x" size={15} />
          </button>
        </div>
      </div>
      <div class="lightbox-img-wrap">
        <img src={thumbUrls[previewItem.id]} alt={previewItem.fileName} />
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.68);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    z-index: 200;
  }

  .modal-card {
    width: min(1020px, 100%);
    max-height: 86vh;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }

  .modal-title-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .modal-title-wrap h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .count-pill {
    font-size: 11px;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .modal-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .modal-body {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
  }

  .empty-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 52px 20px;
    color: var(--text-muted);
    text-align: center;
  }

  .empty-box p {
    margin: 0;
    font-size: 14px;
    color: var(--text-secondary);
  }

  .snap-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 14px;
  }

  .snap-card {
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  .snap-thumb-btn {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    padding: 0;
    border: none;
    background: #000;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .snap-thumb-btn img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    transition: transform 0.2s ease;
  }

  .snap-thumb-btn:hover img {
    transform: scale(1.03);
  }

  .snap-res-badge,
  .snap-time-badge {
    position: absolute;
    bottom: 6px;
    font-size: 11px;
    font-family: var(--font-mono);
    padding: 1px 6px;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.75);
    color: #fff;
  }

  .snap-res-badge {
    left: 6px;
  }

  .snap-time-badge {
    right: 6px;
  }

  .snap-meta {
    padding: 8px 10px 4px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .snap-filename {
    font-size: 12px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .snap-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .snap-card-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px 10px;
  }

  .snap-card-actions .btn-primary {
    flex: 1;
  }

  .btn-danger-ghost,
  .btn-del:hover {
    color: var(--danger);
  }

  .lightbox-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.88);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    z-index: 250;
  }

  .lightbox-content {
    max-width: 96vw;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .lightbox-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: #f8fafc;
  }

  .lightbox-name {
    font-size: 13px;
    font-family: var(--font-mono);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 65vw;
  }

  .lightbox-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .lightbox-dim {
    font-size: 12px;
    font-family: var(--font-mono);
    color: #cbd5e1;
  }

  .lightbox-img-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: auto;
  }

  .lightbox-img-wrap img {
    max-width: 92vw;
    max-height: 82vh;
    object-fit: contain;
    border-radius: 6px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);
  }

  @media (max-width: 640px) {
    .modal-backdrop {
      padding: 10px;
    }

    .modal-card {
      max-height: 92vh;
      border-radius: var(--radius-md);
    }

    .modal-header {
      padding: 12px 14px;
      gap: 8px;
    }

    .modal-actions {
      flex-wrap: wrap;
    }

    .modal-body {
      padding: 12px;
    }

    .snap-grid {
      grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));
      gap: 10px;
    }

    .lightbox-backdrop {
      padding: 10px;
    }

    .lightbox-bar {
      flex-wrap: wrap;
      gap: 8px;
    }

    .lightbox-name {
      max-width: 100%;
    }
  }
</style>

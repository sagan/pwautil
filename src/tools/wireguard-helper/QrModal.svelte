<script lang="ts">
  import QRCode from "qrcode";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  interface Props {
    open: boolean;
    title: string;
    content: string;
    onClose: () => void;
  }

  let { open, title, content, onClose }: Props = $props();

  let qrDataUrl = $state("");
  let qrError = $state("");

  $effect(() => {
    if (!open || !content) {
      qrDataUrl = "";
      qrError = "";
      return;
    }
    let cancelled = false;
    qrError = "";
    QRCode.toDataURL(content, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 320,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) qrDataUrl = url;
      })
      .catch((e) => {
        if (!cancelled) {
          qrError = e instanceof Error ? e.message : String(e);
        }
      });
    return () => {
      cancelled = true;
    };
  });

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && open) onClose();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <div class="qr-backdrop" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
    <div class="qr-dialog" role="dialog" aria-modal="true" aria-label={title} tabindex="-1" onclick={(e) => e.stopPropagation()}>
      <div class="qr-head">
        <div class="qr-title">
          <Icon name="qr-code" size={16} />
          <span>{title}</span>
        </div>
        <button type="button" class="btn btn-sm btn-ghost" onclick={onClose} aria-label={t("common.close")}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <div class="qr-body">
        {#if qrError}
          <div class="alert alert-error">{qrError}</div>
        {:else if qrDataUrl}
          <div class="qr-frame">
            <img src={qrDataUrl} alt={title} width="280" height="280" />
          </div>
          <p class="qr-hint">{t("wg.qr.hint")}</p>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .qr-backdrop {
    position: fixed;
    inset: 0;
    z-index: 200;
    background: rgba(15, 23, 42, 0.55);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .qr-dialog {
    width: 100%;
    max-width: 360px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .qr-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
  }

  .qr-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 14px;
  }

  .qr-body {
    padding: 18px 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .qr-frame {
    background: #ffffff;
    padding: 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    line-height: 0;
  }

  .qr-frame img {
    display: block;
    max-width: 100%;
    height: auto;
  }

  .qr-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    text-align: center;
  }
</style>

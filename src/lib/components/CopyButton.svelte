<script lang="ts">
  import Icon from "./Icon.svelte";
  import { copyToClipboard } from "../utils/clipboard";
  import { t } from "../i18n/i18n.svelte";

  interface Props {
    text?: string;
    getText?: () => string;
    disabled?: boolean;
    label?: string;
    copiedLabel?: string;
    size?: "sm" | "md";
    variant?: "default" | "ghost" | "primary";
  }

  let { text = "", getText, disabled = false, label, copiedLabel, size = "sm", variant = "default" }: Props = $props();
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function handleCopy() {
    const value = getText ? getText() : text;
    const ok = await copyToClipboard(value);
    if (!ok) return;
    copied = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      copied = false;
    }, 1500);
  }
</script>

<button
  type="button"
  class="btn"
  class:btn-sm={size === "sm"}
  class:btn-ghost={variant === "ghost"}
  class:btn-primary={variant === "primary"}
  disabled={disabled || (!getText && !text)}
  onclick={handleCopy}
>
  <Icon name={copied ? "check" : "copy"} size={14} />
  <span>{copied ? (copiedLabel ?? t("common.copied")) : (label ?? t("common.copy"))}</span>
</button>

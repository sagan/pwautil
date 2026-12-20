<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ImageItem } from "./types";
  import type { ImageSourceManager } from "./image-loader";

  interface Props {
    item: ImageItem;
    sourceManager: ImageSourceManager;
    mode?: "cover" | "natural";
    maxEdge?: number;
    alt?: string;
    onloadDimensions?: (w: number, h: number) => void;
  }

  let {
    item,
    sourceManager,
    mode = "cover",
    maxEdge = 420,
    alt = "",
    onloadDimensions,
  }: Props = $props();

  let containerEl = $state<HTMLElement | null>(null);
  let visible = $state(false);
  let src = $state<string | null>(null);
  let loading = $state(false);
  let failed = $state(false);

  let observer: IntersectionObserver | null = null;

  $effect(() => {
    const el = containerEl;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      visible = true;
      return;
    }
    observer?.disconnect();
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visible = true;
            observer?.disconnect();
            break;
          }
        }
      },
      { rootMargin: "260px" },
    );
    observer.observe(el);
    return () => {
      observer?.disconnect();
    };
  });

  $effect(() => {
    const currentItem = item;
    const isVis = visible;
    if (!isVis || !currentItem) return;

    let cancelled = false;
    loading = true;
    failed = false;

    sourceManager
      .getThumbnailUrl(currentItem, maxEdge)
      .then((url) => {
        if (!cancelled) {
          src = url;
          loading = false;
        }
      })
      .catch(() => {
        if (!cancelled) {
          failed = true;
          loading = false;
        }
      });

    return () => {
      cancelled = true;
    };
  });

  onDestroy(() => {
    observer?.disconnect();
  });
</script>

<div class="lazy-thumb" class:natural={mode === "natural"} bind:this={containerEl}>
  {#if src}
    <img
      {src}
      alt={alt || item.name}
      decoding="async"
      class:cover={mode === "cover"}
      class:natural-img={mode === "natural"}
      onload={(e) => {
        const img = e.currentTarget as HTMLImageElement;
        if (img.naturalWidth && img.naturalHeight) {
          item.width = img.naturalWidth;
          item.height = img.naturalHeight;
          onloadDimensions?.(img.naturalWidth, img.naturalHeight);
        }
      }}
    />
  {:else if failed}
    <div class="thumb-placeholder error">!</div>
  {:else}
    <div class="thumb-placeholder" class:shimmer={loading}></div>
  {/if}
</div>

<style>
  .lazy-thumb {
    width: 100%;
    height: 100%;
    position: relative;
    overflow: hidden;
    background: var(--bg-subtle);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .lazy-thumb.natural {
    height: auto;
    min-height: 120px;
  }

  img.cover {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  img.natural-img {
    width: 100%;
    height: auto;
    display: block;
  }

  .thumb-placeholder {
    width: 100%;
    height: 100%;
    min-height: 100px;
    background: var(--bg-subtle);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    font-size: 12px;
  }

  .thumb-placeholder.shimmer {
    background: linear-gradient(
      90deg,
      var(--bg-subtle) 25%,
      var(--bg-hover) 50%,
      var(--bg-subtle) 75%
    );
    background-size: 200% 100%;
    animation: thumb-shimmer 1.2s infinite linear;
  }

  .thumb-placeholder.error {
    color: var(--danger);
    font-weight: 700;
  }

  @keyframes thumb-shimmer {
    0% {
      background-position: 200% 0;
    }
    100% {
      background-position: -200% 0;
    }
  }
</style>

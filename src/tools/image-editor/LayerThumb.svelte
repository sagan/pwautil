<script lang="ts">
  import type { EditorJimpImage } from "./jimp-instance";
  import { renderJimpToCanvas } from "./editor-engine";

  interface Props {
    image: EditorJimpImage;
    version: number;
  }

  let { image, version }: Props = $props();
  let canvasEl = $state<HTMLCanvasElement | null>(null);

  $effect(() => {
    void version;
    if (!canvasEl || !image) return;
    // Scale down large bitmaps via Jimp before rendering tiny 40px thumbnail
    const thumb =
      image.width > 96 || image.height > 96 ? image.clone().scaleToFit({ w: 64, h: 64 }) : image;
    renderJimpToCanvas(thumb, canvasEl);
  });
</script>

<div class="layer-thumb">
  <canvas bind:this={canvasEl}></canvas>
</div>

<style>
  .layer-thumb {
    width: 38px;
    height: 38px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background-image:
      linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
      linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
    background-size: 8px 8px;
    background-position:
      0 0,
      0 4px,
      4px -4px,
      -4px 0;
    background-color: #f8fafc;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    flex-shrink: 0;
  }

  .layer-thumb canvas {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    display: block;
  }
</style>

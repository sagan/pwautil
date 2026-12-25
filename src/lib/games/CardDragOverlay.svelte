<script lang="ts">
  import { getRankLabel, getSuitColor, SUIT_SYMBOL, type Card } from "./cards";

  interface Props {
    cards: Card[];
    x: number;
    y: number;
    offsetX?: number;
    offsetY?: number;
    cardWidth?: number;
    cardHeight?: number;
    stackStep?: number;
  }

  let {
    cards,
    x,
    y,
    offsetX = 38,
    offsetY = 26,
    cardWidth = 80,
    cardHeight = 112,
    stackStep = 24,
  }: Props = $props();
</script>

{#if cards.length > 0}
  <div
    class="card-drag-overlay"
    style="transform: translate3d({x - offsetX}px, {y - offsetY}px, 0); width: {cardWidth}px; height: {cardHeight + (cards.length - 1) * stackStep}px;"
    aria-hidden="true"
  >
    {#each cards as card, i (card.id)}
      <div
        class="drag-card {getSuitColor(card.suit)}"
        style="top: {i * stackStep}px; width: {cardWidth}px; height: {cardHeight}px; z-index: {i + 1};"
      >
        <div class="drag-card-corner">
          <span>{getRankLabel(card.rank)}</span>
          <span>{SUIT_SYMBOL[card.suit]}</span>
        </div>
        <div class="drag-card-center">{SUIT_SYMBOL[card.suit]}</div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .card-drag-overlay {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 10020;
    pointer-events: none;
    will-change: transform;
  }

  .drag-card {
    position: absolute;
    left: 0;
    border-radius: 8px;
    background: #ffffff;
    border: 1px solid #94a3b8;
    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.38), 0 0 0 2px rgba(250, 204, 21, 0.7);
    padding: 5px 6px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    transform: rotate(1.8deg) scale(1.03);
    user-select: none;
  }

  .drag-card.red {
    color: #dc2626;
  }

  .drag-card.black {
    color: #0f172a;
  }

  .drag-card-corner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 700;
    font-size: 14px;
    line-height: 1;
  }

  .drag-card-center {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 30px;
    line-height: 1;
  }
</style>

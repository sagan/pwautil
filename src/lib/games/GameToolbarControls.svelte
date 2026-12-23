<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { t } from "../i18n/i18n.svelte";
  import { gameSound } from "./sound.svelte";
  import { gameFullscreen } from "./fullscreen.svelte";

  interface Props {
    showSound?: boolean;
    showFullscreen?: boolean;
  }

  let { showSound = true, showFullscreen = true }: Props = $props();
</script>

{#if showSound}
  <button
    type="button"
    class="btn btn-sm game-util-btn"
    class:muted={!gameSound.enabled}
    onclick={() => gameSound.toggle()}
    title={gameSound.enabled ? t("game.soundOn") : t("game.soundOff")}
    aria-label={gameSound.enabled ? t("game.soundOn") : t("game.soundOff")}
    aria-pressed={gameSound.enabled}
  >
    <Icon name={gameSound.enabled ? "volume-2" : "volume-x"} size={15} />
  </button>
{/if}

{#if showFullscreen}
  <button
    type="button"
    class="btn btn-sm game-util-btn"
    class:active={gameFullscreen.active}
    onclick={() => void gameFullscreen.toggle()}
    title={gameFullscreen.active ? t("game.exitFullscreen") : t("game.fullscreen")}
    aria-label={gameFullscreen.active ? t("game.exitFullscreen") : t("game.fullscreen")}
    aria-pressed={gameFullscreen.active}
  >
    <Icon name={gameFullscreen.active ? "minimize" : "maximize"} size={15} />
  </button>
{/if}

<style>
  .game-util-btn {
    padding: 4px 7px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }

  .game-util-btn.muted {
    color: var(--text-muted);
  }

  .game-util-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: var(--primary);
  }
</style>

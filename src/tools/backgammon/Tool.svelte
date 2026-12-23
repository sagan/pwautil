<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import {
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import {
    playCaptureSound,
    playClearSound,
    playDiceSound,
    playLoseSound,
    playPieceSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    applyBackgammonSteps,
    calculatePipCount,
    createNewBackgammon,
    findBestBackgammonTurn,
    getLegalMovesFrom,
    getMovableSources,
    isValidBackgammonState,
    rollDice,
    undoBackgammon,
    type BackgammonColor,
    type BackgammonDifficulty,
    type BackgammonMode,
    type BackgammonMoveOption,
    type BackgammonState,
    type BackgammonStep,
    type PointLoc,
  } from "./engine";

  const TOOL_ID = "backgammon" as const;

  let game = $state<BackgammonState>(createNewBackgammon("ai", "medium", "white"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selectedFrom = $state<number | "bar" | null>(null);
  let flipped = $state(false);
  let aiThinking = $state(false);
  let hintStep = $state<BackgammonStep | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimers: ReturnType<typeof setTimeout>[] = [];

  // Derived board metrics
  let whitePips = $derived(calculatePipCount({ points: game.points, bar: game.bar, borneOff: game.borneOff }, "white"));
  let blackPips = $derived(calculatePipCount({ points: game.points, bar: game.bar, borneOff: game.borneOff }, "black"));

  let isHumanTurn = $derived(
    game.phase !== "finished" && (game.mode === "pvp" || game.turn === game.playerColor),
  );

  let movableSources = $derived.by(() => {
    if (!isHumanTurn || game.phase !== "moving" || aiThinking) return new Set<number | "bar">();
    return new Set(getMovableSources(game));
  });

  let legalOptionsFromSelected = $derived.by(() => {
    if (selectedFrom === null || !isHumanTurn || game.phase !== "moving" || aiThinking) {
      return new Map<string, BackgammonMoveOption>();
    }
    const opts = getLegalMovesFrom(game, selectedFrom);
    const map = new Map<string, BackgammonMoveOption>();
    for (const opt of opts) {
      map.set(String(opt.to), opt);
    }
    return map;
  });

  // Board point ordering:
  // Normal (White home bottom-right):
  //   Top-left: 12..17 (pts 13..18), Top-right: 18..23 (pts 19..24)
  //   Bottom-left: 11..6 (pts 12..7), Bottom-right: 5..0 (pts 6..1)
  // Flipped (Black home bottom-right):
  //   Top-left: 11..6 (pts 12..7), Top-right: 5..0 (pts 6..1)
  //   Bottom-left: 12..17 (pts 13..18), Bottom-right: 18..23 (pts 19..24)
  let topLeftPoints = $derived(flipped ? [11, 10, 9, 8, 7, 6] : [12, 13, 14, 15, 16, 17]);
  let topRightPoints = $derived(flipped ? [5, 4, 3, 2, 1, 0] : [18, 19, 20, 21, 22, 23]);
  let bottomLeftPoints = $derived(flipped ? [12, 13, 14, 15, 16, 17] : [11, 10, 9, 8, 7, 6]);
  let bottomRightPoints = $derived(flipped ? [18, 19, 20, 21, 22, 23] : [5, 4, 3, 2, 1, 0]);
  let topTrayColor = $derived<BackgammonColor>(flipped ? "white" : "black");
  let bottomTrayColor = $derived<BackgammonColor>(flipped ? "black" : "white");

  // Dice display items with used state
  let diceDisplay = $derived.by(() => {
    if (!game.dice) return [];
    const [d1, d2] = game.dice;
    const total = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
    const rem = [...game.remainingDice];
    return total.map((val) => {
      const idx = rem.indexOf(val);
      if (idx !== -1) {
        rem.splice(idx, 1);
        return { value: val, used: false };
      }
      return { value: val, used: true };
    });
  });

  // Pip positions on a 3x3 grid for SVG die faces
  const DIE_PIPS: Record<number, Array<[number, number]>> = {
    1: [[50, 50]],
    2: [[26, 26], [74, 74]],
    3: [[26, 26], [50, 50], [74, 74]],
    4: [[26, 26], [74, 26], [26, 74], [74, 74]],
    5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
    6: [[26, 24], [74, 24], [26, 50], [74, 50], [26, 76], [74, 76]],
  };

  function statusSummary(s: BackgammonState): string {
    if (s.phase === "finished" && s.winner) {
      const base = s.winner === "white" ? t("game.backgammon.whiteWins") : t("game.backgammon.blackWins");
      if (s.winType === "backgammon") return `${base} (${t("game.backgammon.backgammonWin")})`;
      if (s.winType === "gammon") return `${base} (${t("game.backgammon.gammonWin")})`;
      return base;
    }
    if (s.phase === "rolling") {
      return s.turn === "white" ? t("game.backgammon.whiteRoll") : t("game.backgammon.blackRoll");
    }
    return s.turn === "white" ? t("game.backgammon.whiteMove") : t("game.backgammon.blackMove");
  }

  function buildMeta(s: BackgammonState) {
    const wp = calculatePipCount({ points: s.points, bar: s.bar, borneOff: s.borneOff }, "white");
    const bp = calculatePipCount({ points: s.points, bar: s.bar, borneOff: s.borneOff }, "black");
    const modeStr = s.mode === "ai" ? `AI (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.backgammon.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `⚪ ${s.borneOff.white}/15 (${wp}) : ⚫ ${s.borneOff.black}/15 (${bp}) | ${t("game.moves")}: ${s.moves}`,
      outputPreview: statusSummary(s),
    };
  }

  function scheduleSave(immediate = false) {
    if (!initialized || !docId) return;
    if (saveTimer) clearTimeout(saveTimer);
    const run = () => {
      saveTimer = null;
      const snap = $state.snapshot(game);
      void persistGameSession(TOOL_ID, docId, createdAt, snap, buildMeta(snap));
    };
    if (immediate) run();
    else saveTimer = setTimeout(run, 350);
  }

  function cancelAi() {
    for (const id of aiTimers) clearTimeout(id);
    aiTimers = [];
    aiThinking = false;
  }

  function autoSelectIfForced() {
    if (!isHumanTurn || game.phase !== "moving") {
      selectedFrom = null;
      return;
    }
    if (game.bar[game.turn] > 0) {
      selectedFrom = "bar";
    } else {
      selectedFrom = null;
    }
  }

  function playBackgammonStepSound(steps: BackgammonStep[], next: BackgammonState) {
    if (next.phase === "finished") {
      if (next.mode === "ai" && next.winner !== next.playerColor) playLoseSound();
      else playWinSound();
    } else if (steps.some((s) => s.hit)) {
      playCaptureSound();
    } else if (steps.some((s) => s.to === "off")) {
      playClearSound();
    } else {
      playPieceSound();
    }
  }

  function maybeTriggerAi() {
    cancelAi();
    if (game.mode !== "ai" || game.phase === "finished") return;
    if (game.turn === game.playerColor) return;

    aiThinking = true;

    const runAiTurn = () => {
      if (game.phase === "rolling") {
        game = rollDice(game);
        playDiceSound();
        scheduleSave();
        if (game.phase !== "moving" || game.turn === game.playerColor) {
          // AI had no legal moves and passed
          aiThinking = false;
          autoSelectIfForced();
          return;
        }
      }

      // Compute AI's full turn after a short pause so user can see the dice
      const thinkTimer = setTimeout(() => {
        const snap = $state.snapshot(game);
        const bestSteps = findBestBackgammonTurn(snap, snap.difficulty);

        if (!bestSteps || bestSteps.length === 0) {
          aiThinking = false;
          return;
        }

        // Play each step one by one so the player can follow AI's moves
        const playStep = (idx: number) => {
          if (idx >= bestSteps.length || game.phase !== "moving" || game.turn === game.playerColor) {
            aiThinking = false;
            scheduleSave(game.phase === "finished");
            autoSelectIfForced();
            // In case AI somehow has another turn
            if (game.phase !== "finished" && game.turn !== game.playerColor) {
              maybeTriggerAi();
            }
            return;
          }

          const next = applyBackgammonSteps(game, [bestSteps[idx]]);
          if (next) {
            game = next;
            playBackgammonStepSound([bestSteps[idx]], next);
            scheduleSave(game.phase === "finished");
          }

          if (idx + 1 < bestSteps.length && game.phase === "moving" && game.turn !== game.playerColor) {
            const stepTimer = setTimeout(() => playStep(idx + 1), 320);
            aiTimers.push(stepTimer);
          } else {
            aiThinking = false;
            autoSelectIfForced();
          }
        };

        playStep(0);
      }, 420);

      aiTimers.push(thinkTimer);
    };

    const startTimer = setTimeout(runAiTurn, 260);
    aiTimers.push(startTimer);
  }

  function startNewGame(
    mode: BackgammonMode = game.mode,
    difficulty: BackgammonDifficulty = game.difficulty,
    playerColor: BackgammonColor = game.playerColor,
  ) {
    cancelAi();
    selectedFrom = null;
    hintStep = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewBackgammon(mode, difficulty, playerColor);
    flipped = mode === "ai" && playerColor === "black";
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handleRoll() {
    if (aiThinking || !isHumanTurn || game.phase !== "rolling") return;
    hintStep = null;
    game = rollDice(game);
    playDiceSound();
    scheduleSave();
    autoSelectIfForced();
    if (game.phase !== "finished" && game.mode === "ai" && game.turn !== game.playerColor) {
      maybeTriggerAi();
    }
  }

  function executeOption(opt: BackgammonMoveOption) {
    const next = applyBackgammonSteps(game, opt.steps);
    if (!next) return;
    game = next;
    hintStep = null;
    playBackgammonStepSound(opt.steps, next);
    scheduleSave(game.phase === "finished");
    autoSelectIfForced();
    maybeTriggerAi();
  }

  function handlePointClick(idx: number) {
    if (aiThinking || !isHumanTurn || game.phase !== "moving") return;

    // If clicking a legal target of the currently selected source, execute move
    const targetOpt = legalOptionsFromSelected.get(String(idx));
    if (targetOpt) {
      executeOption(targetOpt);
      return;
    }

    // Otherwise toggle/select this point if it's movable
    if (movableSources.has(idx)) {
      if (selectedFrom === idx) {
        // Clicking the same selected point again: if there's only 1 legal move from it, play it; else deselect
        const opts = getLegalMovesFrom(game, idx);
        if (opts.length === 1) {
          executeOption(opts[0]);
        } else {
          selectedFrom = null;
        }
      } else {
        selectedFrom = idx;
        playSelectSound();
      }
    } else {
      selectedFrom = null;
    }
  }

  function handleBarClick(color: BackgammonColor) {
    if (aiThinking || !isHumanTurn || game.phase !== "moving") return;
    if (color !== game.turn) return;
    if (movableSources.has("bar")) {
      selectedFrom = selectedFrom === "bar" ? null : "bar";
    }
  }

  function handleBearOffClick(color: BackgammonColor) {
    if (aiThinking || !isHumanTurn || game.phase !== "moving") return;
    if (color !== game.turn) return;
    const opt = legalOptionsFromSelected.get("off");
    if (opt) {
      executeOption(opt);
    }
  }

  function handleUndo() {
    cancelAi();
    hintStep = null;
    selectedFrom = null;
    if (game.history.length === 0) return;

    if (game.mode === "ai") {
      // Undo back to the most recent human decision state
      let steps = 1;
      while (steps < game.history.length) {
        const entry = game.history[game.history.length - steps];
        if (entry.turn === game.playerColor && entry.phase === "moving") break;
        if (entry.turn === game.playerColor && entry.phase === "rolling" && steps > 1) break;
        steps++;
      }
      game = undoBackgammon(game, steps);
    } else {
      game = undoBackgammon(game, 1);
    }
    playUndoSound();
    scheduleSave();
    autoSelectIfForced();
  }

  function handleHint() {
    if (aiThinking || !isHumanTurn || game.phase !== "moving") return;
    const snap = $state.snapshot(game);
    const best = findBestBackgammonTurn(snap, "hard");
    if (best && best.length > 0) {
      hintStep = best[0];
      selectedFrom = best[0].from;
    }
  }

  function isLastStepFrom(loc: PointLoc): boolean {
    return game.lastTurnSteps.some((s) => s.from === loc);
  }

  function isLastStepTo(loc: PointLoc): boolean {
    return game.lastTurnSteps.some((s) => s.to === loc);
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewBackgammon("ai", "medium", "white"),
      isValidBackgammonState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    flipped = game.mode === "ai" && game.playerColor === "black";
    initialized = true;
    if (!loaded.restored) scheduleSave(true);
    autoSelectIfForced();
    maybeTriggerAi();
  });

  onDestroy(() => {
    cancelAi();
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });
</script>

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("ai", game.difficulty, game.playerColor)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("pvp", game.difficulty, game.playerColor)}
      >
        {t("game.mode.pvp")}
      </button>

      {#if game.mode === "ai"}
        <select
          class="select select-sm"
          value={game.difficulty}
          onchange={(e) => {
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as BackgammonDifficulty;
            scheduleSave();
          }}
        >
          <option value="easy">{t("game.ai.easy")}</option>
          <option value="medium">{t("game.ai.medium")}</option>
          <option value="hard">{t("game.ai.hard")}</option>
          <option value="master">{t("game.ai.master")}</option>
        </select>

        <button
          type="button"
          class="btn btn-sm"
          onclick={() => startNewGame("ai", game.difficulty, game.playerColor === "white" ? "black" : "white")}
        >
          {game.playerColor === "white" ? t("game.backgammon.playWhite") : t("game.backgammon.playBlack")}
        </button>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button type="button" class="btn btn-sm" onclick={() => (flipped = !flipped)}>
        {t("game.flipBoard")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleHint}
        disabled={game.phase !== "moving" || !isHumanTurn || aiThinking}
      >
        {t("game.hint")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => startNewGame(game.mode, game.difficulty, game.playerColor)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <div class="bg-layout">
    <div class="panel board-panel">
      <!-- Score & Status Header -->
      <div class="status-bar">
        <div class="player-chip" class:active-turn={game.phase !== "finished" && game.turn === "white"}>
          <span class="chip-stone white"></span>
          <span class="chip-name">{t("game.backgammon.white")}</span>
          <span class="chip-meta">{t("game.backgammon.pip")}: <strong>{whitePips}</strong></span>
          <span class="chip-meta">{t("game.backgammon.off")}: <strong>{game.borneOff.white}/15</strong></span>
        </div>

        <div class="turn-banner">
          {#if aiThinking}
            <span class="status-text">{t("game.aiThinking")}</span>
          {:else}
            <span class="status-text">{statusSummary(game)}</span>
          {/if}
          {#if game.passedNotice}
            <span class="pass-badge">
              {game.passedNotice === "white" ? t("game.backgammon.whitePassed") : t("game.backgammon.blackPassed")}
            </span>
          {/if}
        </div>

        <div class="player-chip" class:active-turn={game.phase !== "finished" && game.turn === "black"}>
          <span class="chip-stone black"></span>
          <span class="chip-name">{t("game.backgammon.black")}</span>
          <span class="chip-meta">{t("game.backgammon.pip")}: <strong>{blackPips}</strong></span>
          <span class="chip-meta">{t("game.backgammon.off")}: <strong>{game.borneOff.black}/15</strong></span>
        </div>
      </div>

      <!-- Dice & Roll Action Strip -->
      <div class="dice-strip">
        {#if game.phase === "rolling" && isHumanTurn && !aiThinking}
          <button type="button" class="btn btn-primary roll-btn" onclick={handleRoll}>
            🎲 {t("game.backgammon.rollDice")}
          </button>
        {:else if game.phase === "finished"}
          <button
            type="button"
            class="btn btn-primary roll-btn"
            onclick={() => startNewGame(game.mode, game.difficulty, game.playerColor)}
          >
            {t("game.playAgain")}
          </button>
        {/if}

        {#if diceDisplay.length > 0}
          <div class="dice-group" aria-label="Dice">
            {#each diceDisplay as d}
              <div class="die-face" class:die-used={d.used}>
                <svg viewBox="0 0 100 100" width="32" height="32" aria-hidden="true">
                  <rect x="4" y="4" width="92" height="92" rx="18" fill="currentColor" class="die-bg" />
                  {#each DIE_PIPS[d.value] ?? [] as [cx, cy]}
                    <circle {cx} {cy} r="10" class="die-pip" />
                  {/each}
                </svg>
              </div>
            {/each}
          </div>
        {:else if game.phase === "rolling"}
          <span class="dice-placeholder">{t("game.backgammon.clickRollHint")}</span>
        {/if}
      </div>

      <!-- Backgammon Wooden Board -->
      <div class="bg-board-wrapper">
        <div class="bg-board">
          <!-- Left Half (Outer Board) -->
          <div class="board-half">
            <!-- Top Row Left -->
            <div class="point-row top-row">
              {#each topLeftPoints as idx, pos}
                {@const count = Math.abs(game.points[idx])}
                {@const owner = game.points[idx] > 0 ? "white" : game.points[idx] < 0 ? "black" : null}
                {@const isMovable = movableSources.has(idx)}
                {@const isSelected = selectedFrom === idx}
                {@const targetOpt = legalOptionsFromSelected.get(String(idx))}
                {@const isHintFrom = hintStep && hintStep.from === idx}
                {@const isHintTo = hintStep && hintStep.to === idx}
                {@const isLast = isLastStepTo(idx) || isLastStepFrom(idx)}
                <button
                  type="button"
                  class="point top-point"
                  class:dark-tri={pos % 2 === 0}
                  class:light-tri={pos % 2 === 1}
                  class:movable={isMovable}
                  class:selected={isSelected}
                  class:target={Boolean(targetOpt)}
                  class:target-hit={Boolean(targetOpt?.steps.some((s) => s.hit))}
                  class:hint-from={isHintFrom}
                  class:hint-to={isHintTo}
                  class:last-highlight={isLast}
                  onclick={() => handlePointClick(idx)}
                  aria-label="Point {idx + 1}"
                >
                  <span class="point-num">{idx + 1}</span>
                  <div class="triangle"></div>
                  <div class="checker-stack top-stack">
                    {#if owner && count > 0}
                      {#each Array(Math.min(count, 5)) as _, ci}
                        <span
                          class="checker {owner}"
                          class:top-selected={isSelected && ci === Math.min(count, 5) - 1}
                        >
                          {#if count > 5 && ci === 4}
                            <span class="stack-badge">{count}</span>
                          {/if}
                        </span>
                      {/each}
                    {/if}
                  </div>
                  {#if targetOpt}
                    <span class="target-pill">
                      {targetOpt.steps.map((s) => s.die).join("+")}
                    </span>
                  {/if}
                </button>
              {/each}
            </div>

            <div class="board-mid-gap"></div>

            <!-- Bottom Row Left -->
            <div class="point-row bottom-row">
              {#each bottomLeftPoints as idx, pos}
                {@const count = Math.abs(game.points[idx])}
                {@const owner = game.points[idx] > 0 ? "white" : game.points[idx] < 0 ? "black" : null}
                {@const isMovable = movableSources.has(idx)}
                {@const isSelected = selectedFrom === idx}
                {@const targetOpt = legalOptionsFromSelected.get(String(idx))}
                {@const isHintFrom = hintStep && hintStep.from === idx}
                {@const isHintTo = hintStep && hintStep.to === idx}
                {@const isLast = isLastStepTo(idx) || isLastStepFrom(idx)}
                <button
                  type="button"
                  class="point bottom-point"
                  class:dark-tri={pos % 2 === 1}
                  class:light-tri={pos % 2 === 0}
                  class:movable={isMovable}
                  class:selected={isSelected}
                  class:target={Boolean(targetOpt)}
                  class:target-hit={Boolean(targetOpt?.steps.some((s) => s.hit))}
                  class:hint-from={isHintFrom}
                  class:hint-to={isHintTo}
                  class:last-highlight={isLast}
                  onclick={() => handlePointClick(idx)}
                  aria-label="Point {idx + 1}"
                >
                  {#if targetOpt}
                    <span class="target-pill">
                      {targetOpt.steps.map((s) => s.die).join("+")}
                    </span>
                  {/if}
                  <div class="checker-stack bottom-stack">
                    {#if owner && count > 0}
                      {#each Array(Math.min(count, 5)) as _, ci}
                        <span
                          class="checker {owner}"
                          class:top-selected={isSelected && ci === Math.min(count, 5) - 1}
                        >
                          {#if count > 5 && ci === 4}
                            <span class="stack-badge">{count}</span>
                          {/if}
                        </span>
                      {/each}
                    {/if}
                  </div>
                  <div class="triangle"></div>
                  <span class="point-num">{idx + 1}</span>
                </button>
              {/each}
            </div>
          </div>

          <!-- Center Bar -->
          <div class="center-bar">
            <button
              type="button"
              class="bar-slot"
              class:movable={game.turn === topTrayColor && movableSources.has("bar")}
              class:selected={game.turn === topTrayColor && selectedFrom === "bar"}
              class:hint-from={game.turn === topTrayColor && hintStep?.from === "bar"}
              onclick={() => handleBarClick(topTrayColor)}
              aria-label="Bar {topTrayColor}"
            >
              {#if game.bar[topTrayColor] > 0}
                <div class="bar-stack">
                  {#each Array(Math.min(game.bar[topTrayColor], 4)) as _, ci}
                    <span class="checker {topTrayColor} bar-checker">
                      {#if game.bar[topTrayColor] > 1 && ci === Math.min(game.bar[topTrayColor], 4) - 1}
                        <span class="stack-badge">{game.bar[topTrayColor]}</span>
                      {/if}
                    </span>
                  {/each}
                </div>
              {/if}
            </button>

            <div class="bar-label">{t("game.backgammon.bar")}</div>

            <button
              type="button"
              class="bar-slot"
              class:movable={game.turn === bottomTrayColor && movableSources.has("bar")}
              class:selected={game.turn === bottomTrayColor && selectedFrom === "bar"}
              class:hint-from={game.turn === bottomTrayColor && hintStep?.from === "bar"}
              onclick={() => handleBarClick(bottomTrayColor)}
              aria-label="Bar {bottomTrayColor}"
            >
              {#if game.bar[bottomTrayColor] > 0}
                <div class="bar-stack">
                  {#each Array(Math.min(game.bar[bottomTrayColor], 4)) as _, ci}
                    <span class="checker {bottomTrayColor} bar-checker">
                      {#if game.bar[bottomTrayColor] > 1 && ci === Math.min(game.bar[bottomTrayColor], 4) - 1}
                        <span class="stack-badge">{game.bar[bottomTrayColor]}</span>
                      {/if}
                    </span>
                  {/each}
                </div>
              {/if}
            </button>
          </div>

          <!-- Right Half (Home Boards) -->
          <div class="board-half">
            <!-- Top Row Right -->
            <div class="point-row top-row">
              {#each topRightPoints as idx, pos}
                {@const count = Math.abs(game.points[idx])}
                {@const owner = game.points[idx] > 0 ? "white" : game.points[idx] < 0 ? "black" : null}
                {@const isMovable = movableSources.has(idx)}
                {@const isSelected = selectedFrom === idx}
                {@const targetOpt = legalOptionsFromSelected.get(String(idx))}
                {@const isHintFrom = hintStep && hintStep.from === idx}
                {@const isHintTo = hintStep && hintStep.to === idx}
                {@const isLast = isLastStepTo(idx) || isLastStepFrom(idx)}
                <button
                  type="button"
                  class="point top-point"
                  class:dark-tri={pos % 2 === 0}
                  class:light-tri={pos % 2 === 1}
                  class:movable={isMovable}
                  class:selected={isSelected}
                  class:target={Boolean(targetOpt)}
                  class:target-hit={Boolean(targetOpt?.steps.some((s) => s.hit))}
                  class:hint-from={isHintFrom}
                  class:hint-to={isHintTo}
                  class:last-highlight={isLast}
                  onclick={() => handlePointClick(idx)}
                  aria-label="Point {idx + 1}"
                >
                  <span class="point-num">{idx + 1}</span>
                  <div class="triangle"></div>
                  <div class="checker-stack top-stack">
                    {#if owner && count > 0}
                      {#each Array(Math.min(count, 5)) as _, ci}
                        <span
                          class="checker {owner}"
                          class:top-selected={isSelected && ci === Math.min(count, 5) - 1}
                        >
                          {#if count > 5 && ci === 4}
                            <span class="stack-badge">{count}</span>
                          {/if}
                        </span>
                      {/each}
                    {/if}
                  </div>
                  {#if targetOpt}
                    <span class="target-pill">
                      {targetOpt.steps.map((s) => s.die).join("+")}
                    </span>
                  {/if}
                </button>
              {/each}
            </div>

            <div class="board-mid-gap"></div>

            <!-- Bottom Row Right -->
            <div class="point-row bottom-row">
              {#each bottomRightPoints as idx, pos}
                {@const count = Math.abs(game.points[idx])}
                {@const owner = game.points[idx] > 0 ? "white" : game.points[idx] < 0 ? "black" : null}
                {@const isMovable = movableSources.has(idx)}
                {@const isSelected = selectedFrom === idx}
                {@const targetOpt = legalOptionsFromSelected.get(String(idx))}
                {@const isHintFrom = hintStep && hintStep.from === idx}
                {@const isHintTo = hintStep && hintStep.to === idx}
                {@const isLast = isLastStepTo(idx) || isLastStepFrom(idx)}
                <button
                  type="button"
                  class="point bottom-point"
                  class:dark-tri={pos % 2 === 1}
                  class:light-tri={pos % 2 === 0}
                  class:movable={isMovable}
                  class:selected={isSelected}
                  class:target={Boolean(targetOpt)}
                  class:target-hit={Boolean(targetOpt?.steps.some((s) => s.hit))}
                  class:hint-from={isHintFrom}
                  class:hint-to={isHintTo}
                  class:last-highlight={isLast}
                  onclick={() => handlePointClick(idx)}
                  aria-label="Point {idx + 1}"
                >
                  {#if targetOpt}
                    <span class="target-pill">
                      {targetOpt.steps.map((s) => s.die).join("+")}
                    </span>
                  {/if}
                  <div class="checker-stack bottom-stack">
                    {#if owner && count > 0}
                      {#each Array(Math.min(count, 5)) as _, ci}
                        <span
                          class="checker {owner}"
                          class:top-selected={isSelected && ci === Math.min(count, 5) - 1}
                        >
                          {#if count > 5 && ci === 4}
                            <span class="stack-badge">{count}</span>
                          {/if}
                        </span>
                      {/each}
                    {/if}
                  </div>
                  <div class="triangle"></div>
                  <span class="point-num">{idx + 1}</span>
                </button>
              {/each}
            </div>
          </div>

          <!-- Bear-Off Tray -->
          <div class="bearoff-tray">
            <button
              type="button"
              class="tray-slot"
              class:target={game.turn === topTrayColor && legalOptionsFromSelected.has("off")}
              class:hint-to={game.turn === topTrayColor && hintStep?.to === "off"}
              onclick={() => handleBearOffClick(topTrayColor)}
              aria-label="Bear off {topTrayColor}"
            >
              <span class="tray-title">{t("game.backgammon.off")}</span>
              <div class="tray-discs">
                {#each Array(game.borneOff[topTrayColor]) as _}
                  <span class="tray-disc {topTrayColor}"></span>
                {/each}
              </div>
              <span class="tray-count">{game.borneOff[topTrayColor]}</span>
            </button>

            <button
              type="button"
              class="tray-slot"
              class:target={game.turn === bottomTrayColor && legalOptionsFromSelected.has("off")}
              class:hint-to={game.turn === bottomTrayColor && hintStep?.to === "off"}
              onclick={() => handleBearOffClick(bottomTrayColor)}
              aria-label="Bear off {bottomTrayColor}"
            >
              <span class="tray-count">{game.borneOff[bottomTrayColor]}</span>
              <div class="tray-discs">
                {#each Array(game.borneOff[bottomTrayColor]) as _}
                  <span class="tray-disc {bottomTrayColor}"></span>
                {/each}
              </div>
              <span class="tray-title">{t("game.backgammon.off")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Side Panel: Move Log & Quick Rules -->
    <div class="side-column">
      <div class="panel log-panel">
        <div class="log-title">{t("game.moveHistory")}</div>
        {#if game.moveLog.length === 0}
          <p class="log-empty">{t("game.noMovesYet")}</p>
        {:else}
          <div class="move-list">
            {#each [...game.moveLog].reverse() as entry}
              <div class="move-row">
                <span class="move-num">#{entry.turnNumber}</span>
                <span class="chip-stone small {entry.color}"></span>
                <span class="move-dice">{entry.dice[0]}-{entry.dice[1]}</span>
                <span class="move-text" class:passed-text={entry.passed}>{entry.notation}</span>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <div class="panel rules-panel">
        <div class="log-title">{t("game.backgammon.rulesTitle")}</div>
        <ul class="rules-list">
          <li>{t("game.backgammon.rule1")}</li>
          <li>{t("game.backgammon.rule2")}</li>
          <li>{t("game.backgammon.rule3")}</li>
          <li>{t("game.backgammon.rule4")}</li>
        </ul>
      </div>
    </div>
  </div>
</div>

<style>
  .game-shell {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .game-toolbar {
    margin-bottom: 0;
    padding: 10px 14px;
  }

  .control-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .select-sm {
    width: auto;
    padding: 4px 8px;
    font-size: 13px;
  }

  .bg-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 12px;
    align-items: start;
  }

  @media (max-width: 960px) {
    .bg-layout {
      grid-template-columns: 1fr;
    }
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 14px;
  }

  .status-bar {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .player-chip {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 5px 11px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1.5px solid transparent;
    font-size: 12.5px;
  }

  .player-chip.active-turn {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .chip-name {
    font-weight: 600;
  }

  .chip-meta {
    color: var(--text-muted);
    font-size: 12px;
  }

  .chip-meta strong {
    color: var(--text);
  }

  .chip-stone {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
  }

  .chip-stone.small {
    width: 11px;
    height: 11px;
  }

  .chip-stone.white {
    background: radial-gradient(circle at 35% 30%, #ffffff, #d6cfc2);
    border: 1px solid #9ca3af;
  }

  .chip-stone.black {
    background: radial-gradient(circle at 35% 30%, #4b5563, #0f172a);
    border: 1px solid #475569;
  }

  .turn-banner {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    text-align: center;
  }

  .status-text {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
  }

  .pass-badge {
    font-size: 11.5px;
    color: #d97706;
    font-weight: 600;
  }

  .dice-strip {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    min-height: 38px;
    flex-wrap: wrap;
  }

  .roll-btn {
    padding: 6px 16px;
    font-size: 13.5px;
    font-weight: 600;
  }

  .dice-group {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .die-face {
    display: inline-flex;
    filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.25));
    transition: opacity 0.2s, transform 0.2s;
  }

  .die-face.die-used {
    opacity: 0.35;
    transform: scale(0.9);
  }

  .die-bg {
    fill: #fffdf8;
    stroke: #cbd5e1;
    stroke-width: 4;
  }

  .die-pip {
    fill: #1e293b;
  }

  .dice-placeholder {
    font-size: 12.5px;
    color: var(--text-muted);
  }

  /* Backgammon Board */
  .bg-board-wrapper {
    width: 100%;
    max-width: 780px;
  }

  .bg-board {
    width: 100%;
    aspect-ratio: 15 / 10;
    min-height: 360px;
    display: grid;
    grid-template-columns: 1fr 44px 1fr 46px;
    background: #5c3a21;
    border: 6px solid #3e2514;
    border-radius: 10px;
    padding: 6px;
    gap: 6px;
    box-shadow: inset 0 0 12px rgba(0, 0, 0, 0.45), 0 6px 18px rgba(0, 0, 0, 0.2);
    user-select: none;
  }

  @media (max-width: 640px) {
    .bg-board {
      grid-template-columns: 1fr 30px 1fr 34px;
      min-height: 280px;
      padding: 4px;
      gap: 4px;
      border-width: 4px;
    }
  }

  .board-half {
    display: flex;
    flex-direction: column;
    background: #d8c3a5;
    border-radius: 4px;
    overflow: hidden;
    box-shadow: inset 0 0 8px rgba(0, 0, 0, 0.22);
  }

  .point-row {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    min-height: 0;
  }

  .board-mid-gap {
    height: 16px;
    flex-shrink: 0;
  }

  .point {
    position: relative;
    border: none;
    background: transparent;
    padding: 0;
    cursor: default;
    display: flex;
    flex-direction: column;
    align-items: center;
    overflow: visible;
  }

  .point.movable,
  .point.target {
    cursor: pointer;
  }

  .point-num {
    font-size: 9.5px;
    font-weight: 700;
    color: rgba(62, 37, 20, 0.72);
    line-height: 1;
    z-index: 3;
    padding: 2px 0;
    pointer-events: none;
  }

  .triangle {
    position: absolute;
    left: 6%;
    right: 6%;
    top: 14px;
    bottom: 0;
    z-index: 1;
    pointer-events: none;
    transition: filter 0.14s;
  }

  .bottom-point .triangle {
    top: 0;
    bottom: 14px;
  }

  .top-point .triangle {
    clip-path: polygon(0 0, 100% 0, 50% 92%);
  }

  .bottom-point .triangle {
    clip-path: polygon(50% 8%, 0 100%, 100% 100%);
  }

  .point.dark-tri .triangle {
    background: #8c2f1f;
  }

  .point.light-tri .triangle {
    background: #b99976;
  }

  .point.movable:hover .triangle {
    filter: brightness(1.18);
  }

  .point.selected {
    background: rgba(37, 99, 235, 0.22);
  }

  .point.target {
    background: rgba(34, 197, 94, 0.24);
  }

  .point.target:hover {
    background: rgba(34, 197, 94, 0.38);
  }

  .point.target-hit {
    background: rgba(239, 68, 68, 0.26);
  }

  .point.target-hit:hover {
    background: rgba(239, 68, 68, 0.42);
  }

  .point.hint-from {
    box-shadow: inset 0 0 0 2.5px #38bdf8;
  }

  .point.hint-to {
    box-shadow: inset 0 0 0 2.5px #22c55e;
  }

  .point.last-highlight .point-num {
    color: #92400e;
    text-decoration: underline;
  }

  .checker-stack {
    position: relative;
    z-index: 2;
    width: 100%;
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 2px 0;
    pointer-events: none;
  }

  .top-stack {
    justify-content: flex-start;
  }

  .bottom-stack {
    justify-content: flex-end;
    flex-direction: column-reverse;
  }

  .checker {
    width: min(82%, 38px);
    aspect-ratio: 1 / 1;
    border-radius: 50%;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: -2px 0;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.45);
    transition: transform 0.14s ease, box-shadow 0.14s ease;
    flex-shrink: 0;
  }

  .checker.white {
    background: radial-gradient(circle at 35% 30%, #ffffff 0%, #f3efe6 55%, #cfc6b4 100%);
    border: 1.5px solid #a89f8d;
  }

  .checker.black {
    background: radial-gradient(circle at 35% 30%, #4b5563 0%, #1f2937 55%, #090d16 100%);
    border: 1.5px solid #475569;
  }

  .checker.top-selected {
    transform: scale(1.08);
    box-shadow: 0 0 0 3px #3b82f6, 0 4px 10px rgba(0, 0, 0, 0.5);
    z-index: 4;
  }

  .stack-badge {
    font-size: 11px;
    font-weight: 800;
    line-height: 1;
  }

  .checker.white .stack-badge {
    color: #1e293b;
  }

  .checker.black .stack-badge {
    color: #f8fafc;
  }

  .target-pill {
    position: absolute;
    z-index: 5;
    padding: 1px 6px;
    border-radius: 999px;
    background: #16a34a;
    color: #ffffff;
    font-size: 10px;
    font-weight: 700;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    pointer-events: none;
  }

  .point.target-hit .target-pill {
    background: #dc2626;
  }

  .top-point .target-pill {
    bottom: 4px;
  }

  .bottom-point .target-pill {
    top: 4px;
  }

  /* Center Bar */
  .center-bar {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    background: #4a2d18;
    border-radius: 4px;
    padding: 6px 2px;
    box-shadow: inset 0 0 6px rgba(0, 0, 0, 0.45);
  }

  .bar-slot {
    flex: 1;
    width: 100%;
    border: none;
    background: transparent;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    cursor: default;
  }

  .bar-slot.movable {
    cursor: pointer;
    background: rgba(59, 130, 246, 0.22);
  }

  .bar-slot.selected {
    background: rgba(59, 130, 246, 0.38);
    box-shadow: inset 0 0 0 2px #60a5fa;
  }

  .bar-slot.hint-from {
    box-shadow: inset 0 0 0 2px #38bdf8;
  }

  .bar-stack {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }

  .bar-checker {
    width: 28px;
    margin: -3px 0;
  }

  @media (max-width: 640px) {
    .bar-checker {
      width: 20px;
    }
  }

  .bar-label {
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: rgba(243, 239, 230, 0.55);
    text-transform: uppercase;
    padding: 4px 0;
  }

  /* Bear-off Tray */
  .bearoff-tray {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .tray-slot {
    flex: 1;
    border: 1.5px solid rgba(255, 255, 255, 0.12);
    background: #432815;
    border-radius: 4px;
    padding: 4px 3px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    cursor: default;
    transition: background 0.14s, border-color 0.14s;
  }

  .tray-slot.target {
    cursor: pointer;
    background: rgba(22, 163, 74, 0.35);
    border-color: #22c55e;
  }

  .tray-slot.target:hover {
    background: rgba(22, 163, 74, 0.52);
  }

  .tray-slot.hint-to {
    box-shadow: inset 0 0 0 2px #22c55e;
  }

  .tray-title {
    font-size: 9px;
    font-weight: 700;
    color: rgba(243, 239, 230, 0.65);
  }

  .tray-count {
    font-size: 11px;
    font-weight: 700;
    color: #f3efe6;
  }

  .tray-discs {
    flex: 1;
    width: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 2px;
    padding: 2px 0;
  }

  .tray-disc {
    width: 78%;
    height: 5px;
    border-radius: 2px;
  }

  .tray-disc.white {
    background: linear-gradient(90deg, #e5dfd3, #ffffff, #cfc6b4);
  }

  .tray-disc.black {
    background: linear-gradient(90deg, #111827, #4b5563, #090d16);
  }

  /* Side Panel */
  .side-column {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .log-panel {
    max-height: 360px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .log-title {
    font-weight: 600;
    font-size: 13.5px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 6px;
  }

  .log-empty {
    margin: 0;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .move-list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
  }

  .move-row {
    display: grid;
    grid-template-columns: 28px 14px 32px 1fr;
    align-items: center;
    gap: 6px;
    padding: 3px 5px;
    border-radius: 4px;
  }

  .move-row:nth-child(odd) {
    background: var(--bg-subtle);
  }

  .move-num {
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .move-dice {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .move-text {
    font-family: var(--font-mono, monospace);
    font-size: 11.5px;
    word-break: break-word;
  }

  .passed-text {
    color: var(--text-muted);
  }

  .rules-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .rules-list {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.45;
  }
</style>

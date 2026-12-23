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
    playDrawSound,
    playLoseSound,
    playPieceSound,
    playPromoteSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    CHECKERS_VARIANT_ORDER,
    countPieces,
    createNewCheckers,
    findBestCheckersMove,
    getLegalMoves,
    getRuleConfig,
    getSquareNumber,
    isDarkSquare,
    isValidCheckersState,
    makeCheckersMove,
    undoCheckersMove,
    type CheckersColor,
    type CheckersDifficulty,
    type CheckersMode,
    type CheckersMove,
    type CheckersPiece,
    type CheckersState,
    type CheckersVariant,
  } from "./engine";

  const TOOL_ID = "checkers" as const;

  let game = $state<CheckersState>(createNewCheckers("international", "ai", "medium", "w"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let flipped = $state(false);
  let aiThinking = $state(false);
  let showNumbers = $state(true);

  // Interactive selection & multi-jump chain state
  let selectedPath = $state<[number, number][]>([]);
  let hintMove = $state<CheckersMove | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;

  let cfg = $derived(getRuleConfig(game.variant));
  let counts = $derived(countPieces(game.board));
  let isHumanTurn = $derived(
    game.status === "playing" && !aiThinking && (game.mode === "pvp" || game.turn === game.playerColor),
  );

  let legalMoves = $derived(game.status === "playing" ? getLegalMoves(game.board, game.turn, game.variant) : []);
  let hasMandatoryCapture = $derived(legalMoves.length > 0 && legalMoves[0].captures.length > 0);

  /** Pieces that have at least one legal move this turn. */
  let movableOrigins = $derived.by(() => {
    const set = new Set<string>();
    for (const m of legalMoves) {
      set.add(`${m.from[0]},${m.from[1]}`);
    }
    return set;
  });

  /** Legal moves that match the currently selected path prefix. */
  let matchingMoves = $derived.by(() => {
    if (selectedPath.length === 0) return [] as CheckersMove[];
    return legalMoves.filter((m) => {
      if (m.path.length < selectedPath.length) return false;
      for (let i = 0; i < selectedPath.length; i++) {
        if (m.path[i][0] !== selectedPath[i][0] || m.path[i][1] !== selectedPath[i][1]) return false;
      }
      return true;
    });
  });

  /** Next selectable landing squares for the current step in selectedPath. */
  let nextTargets = $derived.by(() => {
    const map = new Map<string, CheckersMove[]>();
    if (selectedPath.length === 0) return map;
    const nextIdx = selectedPath.length;
    for (const m of matchingMoves) {
      if (nextIdx >= m.path.length) continue;
      const [tr, tc] = m.path[nextIdx];
      const key = `${tr},${tc}`;
      const list = map.get(key) ?? [];
      list.push(m);
      map.set(key, list);
    }
    return map;
  });

  /** Enemy pieces already jumped in an in-progress multi-jump chain. */
  let pendingCapturedSet = $derived.by(() => {
    const set = new Set<string>();
    if (selectedPath.length <= 1 || matchingMoves.length === 0) return set;
    const sample = matchingMoves[0];
    const jumpedCount = selectedPath.length - 1;
    for (let i = 0; i < jumpedCount && i < sample.captures.length; i++) {
      const [cr, cc] = sample.captures[i];
      set.add(`${cr},${cc}`);
    }
    return set;
  });

  /** Visual preview piece position when mid-jump. */
  let inProgressOrigin = $derived(selectedPath.length > 1 ? selectedPath[0] : null);
  let inProgressCurrent = $derived(
    selectedPath.length > 1 ? selectedPath[selectedPath.length - 1] : null,
  );

  function getDisplayPiece(r: number, c: number): CheckersPiece | null {
    if (inProgressOrigin && inProgressCurrent) {
      if (r === inProgressCurrent[0] && c === inProgressCurrent[1]) {
        const orig = game.board[inProgressOrigin[0]][inProgressOrigin[1]];
        if (!orig) return null;
        // In Russian draughts, piece visually promotes mid-jump as soon as it touches king row
        let becameKing = orig.king;
        if (!becameKing && cfg.midJumpPromotion === "continue") {
          for (let i = 1; i < selectedPath.length; i++) {
            const pr = selectedPath[i][0];
            if ((orig.color === "w" && pr === 0) || (orig.color === "b" && pr === cfg.boardSize - 1)) {
              becameKing = true;
              break;
            }
          }
        }
        return { color: orig.color, king: becameKing };
      }
      if (r === inProgressOrigin[0] && c === inProgressOrigin[1]) {
        return null;
      }
    }
    return game.board[r][c];
  }

  function variantLabel(v: CheckersVariant): string {
    return t(`game.checkers.variant.${v}`);
  }

  function statusSummary(s: CheckersState): string {
    if (s.status === "finished") {
      if (s.winner === "draw") {
        if (s.winReason === "forty-move") return `${t("game.status.draw")} (${t("game.checkers.drawForty")})`;
        if (s.winReason === "repetition") return `${t("game.status.draw")} (${t("game.checkers.drawRepetition")})`;
        return t("game.status.draw");
      }
      const base = s.winner === "w" ? t("game.checkers.whiteWins") : t("game.checkers.blackWins");
      if (s.winReason === "stalemate") return `${base} (${t("game.checkers.reasonBlocked")})`;
      return base;
    }
    return s.turn === "w" ? t("game.checkers.whiteTurn") : t("game.checkers.blackTurn");
  }

  function buildMeta(s: CheckersState) {
    const c = countPieces(s.board);
    const modeStr = s.mode === "ai" ? `AI (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.checkers.name")} · ${variantLabel(s.variant)} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `⚪ ${c.whiteTotal} : ⚫ ${c.blackTotal} | ${t("game.moves")}: ${s.moveLog.length}`,
      outputPreview: s.moveLog.slice(-6).join(" ") || statusSummary(s),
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
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
  }

  function playMoveAudio(move: CheckersMove, next: CheckersState) {
    if (next.status === "finished") {
      if (next.winner === "draw") playDrawSound();
      else if (next.mode === "ai" && next.winner !== next.playerColor) playLoseSound();
      else playWinSound();
    } else if (move.promoted) {
      playPromoteSound();
    } else if (move.captures.length > 0) {
      playCaptureSound();
    } else {
      playPieceSound();
    }
  }

  function commitMove(move: CheckersMove) {
    const next = makeCheckersMove(game, move);
    game = next;
    selectedPath = [];
    hintMove = null;
    playMoveAudio(move, next);
    scheduleSave(next.status !== "playing");
    maybeTriggerAi();
  }

  function maybeTriggerAi() {
    cancelAi();
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerColor) return;

    aiThinking = true;
    aiTimer = setTimeout(() => {
      const snap = $state.snapshot(game);
      const best = findBestCheckersMove(snap, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        const next = makeCheckersMove(game, best);
        game = next;
        selectedPath = [];
        hintMove = null;
        playMoveAudio(best, next);
        scheduleSave(next.status !== "playing");
      }
    }, 100);
  }

  function startNewGame(
    variant: CheckersVariant = game.variant,
    mode: CheckersMode = game.mode,
    difficulty: CheckersDifficulty = game.difficulty,
    playerColor?: CheckersColor,
  ) {
    cancelAi();
    selectedPath = [];
    hintMove = null;
    const ruleCfg = getRuleConfig(variant);
    const chosenColor = playerColor ?? (variant !== game.variant ? ruleCfg.firstTurn : game.playerColor);
    flipped = mode === "ai" && chosenColor === "b";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewCheckers(variant, mode, difficulty, chosenColor);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handleSquareClick(r: number, c: number) {
    if (!isHumanTurn) return;
    if (!isDarkSquare(r, c)) return;

    const key = `${r},${c}`;

    // 1. If we have an active selection and clicked a valid next target square
    const candidates = nextTargets.get(key);
    if (candidates && candidates.length > 0) {
      const nextStepLen = selectedPath.length + 1;
      // Check if this hop completes the move
      if (candidates.length === 1 && candidates[0].path.length === nextStepLen) {
        commitMove(candidates[0]);
        return;
      }
      // Otherwise advance along the multi-jump chain
      selectedPath = [...selectedPath, [r, c]];
      playCaptureSound();
      return;
    }

    // 2. If clicking the currently selected square (or origin of a partial chain), deselect
    if (
      selectedPath.length > 0 &&
      selectedPath[selectedPath.length - 1][0] === r &&
      selectedPath[selectedPath.length - 1][1] === c
    ) {
      selectedPath = [];
      return;
    }

    // 3. Clicking another movable piece of current player selects it
    const piece = game.board[r][c];
    if (piece && piece.color === game.turn && movableOrigins.has(key)) {
      selectedPath = [[r, c]];
      playSelectSound();
      return;
    }

    // 4. Otherwise clear selection
    selectedPath = [];
  }

  function handleUndo() {
    cancelAi();
    selectedPath = [];
    hintMove = null;
    const steps = game.mode === "ai" && game.turn === game.playerColor && game.history.length >= 2 ? 2 : 1;
    game = undoCheckersMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  function handleHint() {
    if (!isHumanTurn) return;
    const snap = $state.snapshot(game);
    hintMove = findBestCheckersMove(snap, "medium");
    if (hintMove) {
      selectedPath = [hintMove.from];
      playSelectSound();
    }
  }

  function handleVariantChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value as CheckersVariant;
    startNewGame(val, game.mode, game.difficulty);
  }

  function handleDifficultyChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value as CheckersDifficulty;
    game.difficulty = val;
    scheduleSave();
  }

  function sideToggleLabel(): string {
    const isFirst = game.playerColor === cfg.firstTurn;
    if (game.playerColor === "w") {
      return isFirst ? t("game.checkers.playWhiteFirst") : t("game.checkers.playWhiteSecond");
    }
    return isFirst ? t("game.checkers.playBlackFirst") : t("game.checkers.playBlackSecond");
  }

  function isLastMoveSquare(r: number, c: number): boolean {
    if (!game.lastMove) return false;
    return (
      (game.lastMove.from[0] === r && game.lastMove.from[1] === c) ||
      (game.lastMove.to[0] === r && game.lastMove.to[1] === c)
    );
  }

  function isLastMoveIntermediate(r: number, c: number): boolean {
    if (!game.lastMove || game.lastMove.path.length <= 2) return false;
    for (let i = 1; i < game.lastMove.path.length - 1; i++) {
      if (game.lastMove.path[i][0] === r && game.lastMove.path[i][1] === c) return true;
    }
    return false;
  }

  function isHintSquare(r: number, c: number): boolean {
    if (!hintMove) return false;
    return (
      (hintMove.from[0] === r && hintMove.from[1] === c) ||
      (hintMove.to[0] === r && hintMove.to[1] === c)
    );
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewCheckers("international", "ai", "medium", "w"),
      isValidCheckersState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    flipped = game.mode === "ai" && game.playerColor === "b";
    initialized = true;
    if (!loaded.restored) scheduleSave(true);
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
      <select
        class="select select-sm variant-select"
        value={game.variant}
        onchange={handleVariantChange}
        aria-label={t("game.checkers.variantLabel")}
      >
        {#each CHECKERS_VARIANT_ORDER as v}
          <option value={v}>{variantLabel(v)}</option>
        {/each}
      </select>

      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame(game.variant, "ai", game.difficulty, game.playerColor)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame(game.variant, "pvp", game.difficulty, game.playerColor)}
      >
        {t("game.mode.pvp")}
      </button>

      {#if game.mode === "ai"}
        <select class="select select-sm" value={game.difficulty} onchange={handleDifficultyChange}>
          <option value="easy">{t("game.ai.easy")}</option>
          <option value="medium">{t("game.ai.medium")}</option>
          <option value="hard">{t("game.ai.hard")}</option>
          <option value="master">{t("game.ai.master")}</option>
        </select>

        <button
          type="button"
          class="btn btn-sm"
          onclick={() =>
            startNewGame(game.variant, "ai", game.difficulty, game.playerColor === "w" ? "b" : "w")}
        >
          {sideToggleLabel()}
        </button>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleHint}
        disabled={!isHumanTurn}
      >
        {t("game.hint")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-active={showNumbers}
        onclick={() => (showNumbers = !showNumbers)}
        title={t("game.checkers.toggleNumbers")}
      >
        #
      </button>
      <button type="button" class="btn btn-sm" onclick={() => (flipped = !flipped)}>
        {t("game.flipBoard")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => startNewGame(game.variant, game.mode, game.difficulty, game.playerColor)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <div class="checkers-layout">
    <div class="panel board-panel">
      <div class="score-bar">
        <div class="score-chip" class:active-turn={game.status === "playing" && game.turn === "w"}>
          <span class="piece-dot white"></span>
          <span>{t("game.checkers.white")}</span>
          <strong>{counts.whiteTotal}</strong>
          {#if counts.whiteKings > 0}
            <span class="king-badge" title={t("game.checkers.kings")}>♛{counts.whiteKings}</span>
          {/if}
        </div>

        <div class="turn-center">
          {#if aiThinking}
            <span>{t("game.aiThinking")}</span>
          {:else}
            <span>{statusSummary(game)}</span>
            {#if game.status === "playing" && hasMandatoryCapture && isHumanTurn}
              <span class="capture-pill">
                {cfg.majorityCapture ? t("game.checkers.mustMaxCapture") : t("game.checkers.mustCapture")}
              </span>
            {/if}
          {/if}
        </div>

        <div class="score-chip" class:active-turn={game.status === "playing" && game.turn === "b"}>
          <span class="piece-dot black"></span>
          <span>{t("game.checkers.black")}</span>
          <strong>{counts.blackTotal}</strong>
          {#if counts.blackKings > 0}
            <span class="king-badge" title={t("game.checkers.kings")}>♛{counts.blackKings}</span>
          {/if}
        </div>
      </div>

      <div
        class="checkers-board size-{cfg.boardSize}"
        style="--board-size: {cfg.boardSize};"
        role="grid"
        aria-label={t("tool.checkers.name")}
      >
        {#each Array(cfg.boardSize) as _, vr}
          {@const r = flipped ? cfg.boardSize - 1 - vr : vr}
          {#each Array(cfg.boardSize) as _, vc}
            {@const c = flipped ? cfg.boardSize - 1 - vc : vc}
            {@const dark = isDarkSquare(r, c)}
            {@const key = `${r},${c}`}
            {@const piece = getDisplayPiece(r, c)}
            {@const sqNum = dark ? getSquareNumber(r, c, cfg.boardSize) : 0}
            {@const isSelected =
              selectedPath.length > 0 &&
              selectedPath[selectedPath.length - 1][0] === r &&
              selectedPath[selectedPath.length - 1][1] === c}
            {@const isTarget = nextTargets.has(key)}
            {@const isPendingCaptured = pendingCapturedSet.has(key)}
            {@const isMustCaptureOrigin =
              isHumanTurn &&
              selectedPath.length === 0 &&
              hasMandatoryCapture &&
              movableOrigins.has(key)}
            {@const isLast = isLastMoveSquare(r, c)}
            {@const isLastMid = isLastMoveIntermediate(r, c)}
            {@const isHint = isHintSquare(r, c)}
            <button
              type="button"
              class="sq"
              class:light={!dark}
              class:dark
              class:selected={isSelected}
              class:target={isTarget}
              class:last-move={isLast}
              class:hint-sq={isHint}
              class:clickable={dark && isHumanTurn && (isTarget || (piece && piece.color === game.turn && movableOrigins.has(key)))}
              onclick={() => handleSquareClick(r, c)}
              disabled={!dark}
            >
              {#if dark && showNumbers}
                <span class="sq-num">{sqNum}</span>
              {/if}

              {#if isLastMid && !piece}
                <span class="jump-trail-dot"></span>
              {/if}

              {#if piece}
                <span
                  class="checker {piece.color === 'w' ? 'white-checker' : 'black-checker'}"
                  class:king={piece.king}
                  class:must-capture={isMustCaptureOrigin}
                  class:pending-captured={isPendingCaptured}
                >
                  <span class="checker-inner">
                    {#if piece.king}
                      <svg class="crown-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="M3 18h18v2H3v-2zm0-2L5 7l4.5 4L12 5l2.5 6L19 7l2 9H3z"
                          fill="currentColor"
                        />
                      </svg>
                    {/if}
                  </span>
                </span>
              {/if}

              {#if isTarget}
                <span class="target-dot"></span>
              {/if}
            </button>
          {/each}
        {/each}
      </div>
    </div>

    <div class="side-column">
      <div class="panel rules-panel">
        <div class="panel-title">
          <span>{t("game.checkers.rulesTitle")}</span>
          <span class="variant-tag">{cfg.boardSize}×{cfg.boardSize}</span>
        </div>
        <ul class="rules-list">
          <li>
            <strong>{t("game.checkers.ruleFirstLabel")}:</strong>
            {cfg.firstTurn === "w" ? t("game.checkers.white") : t("game.checkers.black")}
          </li>
          <li>
            <strong>{t("game.checkers.ruleKingLabel")}:</strong>
            {cfg.flyingKing ? t("game.checkers.ruleFlyingKing") : t("game.checkers.ruleShortKing")}
          </li>
          <li>
            <strong>{t("game.checkers.ruleCaptureLabel")}:</strong>
            {#if cfg.manCapturesBackward}
              {t("game.checkers.ruleCaptureBoth")}
            {:else if !cfg.manCanCaptureKing}
              {t("game.checkers.ruleCaptureForwardNoKing")}
            {:else}
              {t("game.checkers.ruleCaptureForward")}
            {/if}
          </li>
          <li>
            <strong>{t("game.checkers.rulePriorityLabel")}:</strong>
            {#if cfg.kingQualityTiebreak}
              {t("game.checkers.ruleMajorityItalian")}
            {:else if cfg.majorityCapture}
              {t("game.checkers.ruleMajority")}
            {:else}
              {t("game.checkers.ruleAnyCapture")}
            {/if}
          </li>
          <li>
            <strong>{t("game.checkers.rulePromoLabel")}:</strong>
            {#if cfg.midJumpPromotion === "continue"}
              {t("game.checkers.rulePromoContinue")}
            {:else if cfg.midJumpPromotion === "stop"}
              {t("game.checkers.rulePromoStop")}
            {:else}
              {t("game.checkers.rulePromoEnd")}
            {/if}
          </li>
        </ul>
      </div>

      <div class="panel log-panel">
        <div class="panel-title">
          <span>{t("game.moveHistory")}</span>
          <span class="move-count-badge">{game.moveLog.length}</span>
        </div>
        {#if game.moveLog.length === 0}
          <p class="log-empty">{t("game.noMovesYet")}</p>
        {:else}
          <div class="move-list mono">
            {#each Array(Math.ceil(game.moveLog.length / 2)) as _, idx}
              <div class="move-row">
                <span class="move-num">{idx + 1}.</span>
                <span>{game.moveLog[idx * 2] ?? ""}</span>
                <span>{game.moveLog[idx * 2 + 1] ?? ""}</span>
              </div>
            {/each}
          </div>
        {/if}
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

  .variant-select {
    font-weight: 600;
  }

  .btn-active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: var(--primary);
  }

  .checkers-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 12px;
    align-items: start;
  }

  @media (max-width: 860px) {
    .checkers-layout {
      grid-template-columns: 1fr;
    }
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .score-bar {
    width: 100%;
    max-width: 560px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .score-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 11px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1.5px solid transparent;
    font-size: 13px;
  }

  .score-chip.active-turn {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .piece-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    display: inline-block;
  }

  .piece-dot.white {
    background: radial-gradient(circle at 35% 30%, #ffffff, #cbd5e1);
    border: 1px solid #94a3b8;
  }

  .piece-dot.black {
    background: radial-gradient(circle at 35% 30%, #4b5563, #111827);
    border: 1px solid #334155;
  }

  .king-badge {
    font-size: 11px;
    font-weight: 700;
    color: #b45309;
    background: rgba(245, 158, 11, 0.16);
    padding: 1px 5px;
    border-radius: 999px;
  }

  .turn-center {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: center;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .capture-pill {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(245, 158, 11, 0.18);
    color: #d97706;
    border: 1px solid rgba(245, 158, 11, 0.45);
  }

  .checkers-board {
    width: min(100%, 560px);
    aspect-ratio: 1 / 1;
    display: grid;
    grid-template-columns: repeat(var(--board-size), 1fr);
    grid-template-rows: repeat(var(--board-size), 1fr);
    border: 4px solid #5c3a1e;
    border-radius: 8px;
    overflow: hidden;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
    user-select: none;
  }

  .sq {
    border: none;
    padding: 0;
    margin: 0;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: default;
    transition: background-color 0.12s ease;
  }

  .sq.light {
    background: #f0d9b5;
  }

  .sq.dark {
    background: #8c5a32;
  }

  .sq.dark.clickable {
    cursor: pointer;
  }

  .sq.dark.clickable:hover {
    background: #9c663a;
  }

  .sq.dark.last-move {
    background: #a4793c;
    box-shadow: inset 0 0 0 2px rgba(250, 204, 21, 0.72);
  }

  .sq.dark.selected {
    background: #b88435;
    box-shadow: inset 0 0 0 3px #fde047;
  }

  .sq.dark.target {
    background: #6d7b38;
  }

  .sq.dark.target:hover {
    background: #7c8d40;
  }

  .sq.dark.hint-sq {
    box-shadow: inset 0 0 0 3px #38bdf8;
  }

  .sq-num {
    position: absolute;
    top: 2px;
    left: 3px;
    font-size: 9px;
    font-weight: 600;
    line-height: 1;
    color: rgba(255, 245, 225, 0.45);
    pointer-events: none;
    font-variant-numeric: tabular-nums;
  }

  .size-12 .sq-num {
    font-size: 8px;
    top: 1px;
    left: 2px;
  }

  .checker {
    width: 80%;
    height: 80%;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    box-shadow:
      0 3px 5px rgba(0, 0, 0, 0.45),
      inset 0 2px 2px rgba(255, 255, 255, 0.25);
    transition: transform 0.14s ease, opacity 0.14s ease;
    pointer-events: none;
  }

  .white-checker {
    background: radial-gradient(circle at 32% 28%, #ffffff 0%, #f1f5f9 55%, #cbd5e1 100%);
    border: 1.5px solid #94a3b8;
    color: #b45309;
  }

  .black-checker {
    background: radial-gradient(circle at 32% 28%, #4b5563 0%, #1f2937 55%, #0f172a 100%);
    border: 1.5px solid #020617;
    color: #fbbf24;
  }

  .checker-inner {
    width: 72%;
    height: 72%;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .white-checker .checker-inner {
    border: 1.5px solid rgba(148, 163, 184, 0.55);
  }

  .black-checker .checker-inner {
    border: 1.5px solid rgba(255, 255, 255, 0.18);
  }

  .checker.king {
    box-shadow:
      0 3px 7px rgba(0, 0, 0, 0.52),
      0 0 0 2px rgba(251, 191, 36, 0.72);
  }

  .checker.must-capture {
    box-shadow:
      0 3px 6px rgba(0, 0, 0, 0.48),
      0 0 0 2.5px #fbbf24;
  }

  .checker.pending-captured {
    opacity: 0.32;
    transform: scale(0.84);
  }

  .crown-icon {
    width: 72%;
    height: 72%;
    filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
  }

  .target-dot {
    width: 30%;
    height: 30%;
    border-radius: 50%;
    background: rgba(254, 240, 138, 0.88);
    box-shadow: 0 0 0 3px rgba(254, 240, 138, 0.25);
    pointer-events: none;
  }

  .jump-trail-dot {
    width: 22%;
    height: 22%;
    border-radius: 50%;
    background: rgba(250, 204, 21, 0.65);
    pointer-events: none;
  }

  .side-column {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .panel-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    font-weight: 700;
    color: var(--text);
    margin-bottom: 8px;
  }

  .variant-tag,
  .move-count-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .rules-list {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--text-muted);
  }

  .rules-list strong {
    color: var(--text);
  }

  .log-panel {
    display: flex;
    flex-direction: column;
    max-height: 340px;
  }

  .log-empty {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .move-list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    padding-right: 4px;
  }

  .move-row {
    display: grid;
    grid-template-columns: 28px 1fr 1fr;
    gap: 6px;
    padding: 2px 4px;
    border-radius: 4px;
  }

  .move-row:nth-child(odd) {
    background: var(--bg-subtle);
  }

  .move-num {
    color: var(--text-muted);
  }
</style>

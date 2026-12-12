<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    deserializeVariables,
    evaluateAll,
    formatRadix,
    getNextVarName,
    isValidVarName,
    serializeVariables,
    type CalcVariable,
    type EvalResult,
  } from "./engine";

  const params = createToolParams({
    mode: "expr",
    expr: "",
    vars: "",
    prog: false,
  });

  // Normalize mode in case URL has an invalid value
  if (params.state.mode !== "expr" && params.state.mode !== "num") {
    params.state.mode = "expr";
  }

  let variables = $state<CalcVariable[]>(deserializeVariables(params.state.vars));
  let varNameDraft = $state("");
  let varNameError = $state("");
  let savedFeedback = $state("");
  let savedTimer: ReturnType<typeof setTimeout> | null = null;
  let copiedKey = $state("");
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let dragReadyIndex = $state<number | null>(null);
  let draggingIndex = $state<number | null>(null);
  let dragOverIndex = $state<number | null>(null);

  let exprInputEl = $state<HTMLInputElement | null>(null);
  let numInputEl = $state<HTMLInputElement | null>(null);

  const OPERATORS: { label: string; insert?: string; action?: "wrap"; titleKey?: string }[] = [
    { label: "+", insert: " + " },
    { label: "−", insert: " - " },
    { label: "×", insert: " * " },
    { label: "÷", insert: " / " },
    { label: "(", insert: "(" },
    { label: ")", insert: ")" },
    { label: "()", action: "wrap", titleKey: "calc.op.wrapParens" },
    { label: "%", insert: " % " },
    { label: "xʸ", insert: " ** ", titleKey: "calc.op.power" },
    { label: "<<", insert: " << ", titleKey: "calc.op.shl" },
    { label: ">>", insert: " >> ", titleKey: "calc.op.shr" },
    { label: "|", insert: " | ", titleKey: "calc.op.bitOr" },
    { label: "&", insert: " & ", titleKey: "calc.op.bitAnd" },
    { label: "^", insert: " ^ ", titleKey: "calc.op.bitXor" },
    { label: "~", insert: "~", titleKey: "calc.op.bitNot" },
    { label: "√", insert: "sqrt(", titleKey: "calc.op.sqrt" },
    { label: "π", insert: "PI", titleKey: "calc.op.pi" },
  ];

  let evaluated = $derived(evaluateAll(params.state.expr, variables));
  let mainResult = $derived(evaluated.mainResult);
  let varResults = $derived(evaluated.varResults);
  let mainRadix = $derived(mainResult.ok && mainResult.value !== undefined ? formatRadix(mainResult.value) : null);

  async function copyRadix(key: string, text: string) {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    copiedKey = key;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedKey = "";
    }, 1200);
  }

  let nextAutoName = $derived(getNextVarName(variables.map((v) => v.name)));
  let targetVarName = $derived(varNameDraft.trim() || nextAutoName);
  let isUpdatingExisting = $derived(variables.some((v) => v.name === targetVarName));
  let canSaveVar = $derived(params.state.expr.trim().length > 0 && isValidVarName(targetVarName));

  function syncVarsToParams() {
    params.state.vars = serializeVariables(variables);
  }

  $effect(() => {
    // Track reactive URL params
    const mode = params.state.mode;
    const expr = params.state.expr;
    const varsStr = params.state.vars;
    const prog = params.state.prog;
    params.syncToUrl();

    if (expr.trim() && mainResult.ok && mainResult.formatted !== undefined) {
      const varCount = variables.length;
      const summary =
        varCount > 0
          ? `${expr.trim()} = ${mainResult.formatted} (${varCount} ${t("calc.varsUnit")})`
          : `${expr.trim()} = ${mainResult.formatted}`;
      historyStore.recordDebounced("calculator", {
        summary,
        inputPreview: expr.trim(),
        outputPreview: mainResult.formatted,
        params: { mode, expr, vars: varsStr, prog },
      });
    }
  });

  function formatError(res: EvalResult): string {
    if (res.ok || !res.errorCode || res.errorCode === "empty") return "";
    switch (res.errorCode) {
      case "waiting_operand":
        return t("calc.err.waitingOperand");
      case "unclosed_paren":
        return t("calc.err.unclosedParen");
      case "waiting_member":
        return t("calc.err.waitingMember");
      case "empty_paren":
        return t("calc.err.emptyParen");
      case "unknown_var":
        return t("calc.err.unknownVar", { name: res.errorDetail ?? "" });
      case "unknown_fn":
        return t("calc.err.unknownFn", { name: res.errorDetail ?? "" });
      case "circular_ref":
        return t("calc.err.circularRef", { chain: res.errorDetail ?? "" });
      case "invalid_result":
        return t("calc.err.invalidResult");
      case "invalid_args":
        return t("calc.err.invalidArgs", { name: res.errorDetail ?? "" });
      case "syntax":
      default:
        return res.errorDetail
          ? t("calc.err.syntaxDetail", { token: res.errorDetail })
          : t("calc.err.syntax");
    }
  }

  function wrapWithParens() {
    params.state.mode = "expr";
    const trimmed = params.state.expr.trim();
    if (!trimmed) {
      params.state.expr = "()";
      requestAnimationFrame(() => {
        if (exprInputEl) {
          exprInputEl.focus();
          exprInputEl.setSelectionRange(1, 1);
        }
      });
      return;
    }
    params.state.expr = `(${trimmed})`;
    requestAnimationFrame(() => {
      if (exprInputEl) {
        exprInputEl.focus();
        const end = params.state.expr.length;
        exprInputEl.setSelectionRange(end, end);
      }
    });
  }

  function setMode(nextMode: "expr" | "num") {
    if (params.state.mode === nextMode) return;
    if (nextMode === "num") {
      // If current input is an expression, convert to its evaluated numeric value so <input type="number"> can display it
      const trimmed = params.state.expr.trim();
      if (trimmed && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
        if (mainResult.ok && mainResult.formatted !== undefined) {
          params.state.expr = mainResult.formatted;
        }
      }
    }
    params.state.mode = nextMode;
    requestAnimationFrame(() => {
      const el = nextMode === "num" ? numInputEl : exprInputEl;
      el?.focus();
    });
  }

  function insertIntoExpression(snippet: string) {
    // Inserting an operator or variable while in number mode seamlessly switches to expression mode
    if (params.state.mode === "num") {
      params.state.mode = "expr";
      const cur = params.state.expr;
      params.state.expr = cur + snippet;
      requestAnimationFrame(() => {
        if (exprInputEl) {
          exprInputEl.focus();
          const end = params.state.expr.length;
          exprInputEl.setSelectionRange(end, end);
        }
      });
      return;
    }

    const el = exprInputEl;
    const cur = params.state.expr;
    if (el && typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = cur.slice(0, start) + snippet + cur.slice(end);
      params.state.expr = next;
      const caret = start + snippet.length;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(caret, caret);
      });
    } else {
      params.state.expr = cur + snippet;
      requestAnimationFrame(() => {
        if (exprInputEl) {
          exprInputEl.focus();
          const end = params.state.expr.length;
          exprInputEl.setSelectionRange(end, end);
        }
      });
    }
  }

  function handleBackspace() {
    if (params.state.mode === "num") {
      params.state.expr = params.state.expr.slice(0, -1);
      numInputEl?.focus();
      return;
    }
    const el = exprInputEl;
    const cur = params.state.expr;
    if (el && typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (start !== end) {
        params.state.expr = cur.slice(0, start) + cur.slice(end);
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(start, start);
        });
      } else if (start > 0) {
        params.state.expr = cur.slice(0, start - 1) + cur.slice(start);
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(start - 1, start - 1);
        });
      }
    } else {
      params.state.expr = cur.slice(0, -1);
    }
  }

  function clearInput() {
    params.state.expr = "";
    const el = params.state.mode === "num" ? numInputEl : exprInputEl;
    el?.focus();
  }

  function applyResultToInput() {
    if (mainResult.ok && mainResult.formatted !== undefined) {
      params.state.expr = mainResult.formatted;
    }
  }

  function saveAsVariable() {
    const rawExpr = params.state.expr.trim();
    if (!rawExpr) return;

    const name = targetVarName;
    if (!isValidVarName(name)) {
      varNameError = t("calc.err.invalidVarName");
      return;
    }
    varNameError = "";

    const idx = variables.findIndex((v) => v.name === name);
    if (idx >= 0) {
      variables[idx] = { name, expr: rawExpr };
    } else {
      variables.push({ name, expr: rawExpr });
    }
    syncVarsToParams();
    varNameDraft = "";

    savedFeedback = name;
    if (savedTimer) clearTimeout(savedTimer);
    savedTimer = setTimeout(() => {
      savedFeedback = "";
    }, 1400);
  }

  function updateVarExpr(index: number, nextExpr: string) {
    variables[index].expr = nextExpr;
    syncVarsToParams();
  }

  function removeVariable(index: number) {
    variables.splice(index, 1);
    syncVarsToParams();
  }

  function handleDragStart(e: DragEvent, index: number) {
    if (dragReadyIndex !== index) {
      e.preventDefault();
      return;
    }
    draggingIndex = index;
    dragOverIndex = index;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(index));
    }
  }

  function handleDragOver(e: DragEvent, index: number) {
    if (draggingIndex === null) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
    if (dragOverIndex !== index) {
      dragOverIndex = index;
    }
  }

  function handleDrop(e: DragEvent, targetIndex: number) {
    if (draggingIndex === null) return;
    e.preventDefault();
    const fromIndex = draggingIndex;
    if (fromIndex !== targetIndex && fromIndex >= 0 && fromIndex < variables.length) {
      const [moved] = variables.splice(fromIndex, 1);
      variables.splice(targetIndex, 0, moved);
      syncVarsToParams();
    }
    dragReadyIndex = null;
    draggingIndex = null;
    dragOverIndex = null;
  }

  function handleDragEnd() {
    dragReadyIndex = null;
    draggingIndex = null;
    dragOverIndex = null;
  }

  function clearAllVariables() {
    variables = [];
    syncVarsToParams();
  }

  function loadVarToInput(v: CalcVariable) {
    params.state.expr = v.expr;
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v.expr.trim())) {
      params.state.mode = "expr";
    }
    requestAnimationFrame(() => {
      const el = params.state.mode === "num" ? numInputEl : exprInputEl;
      el?.focus();
    });
  }

  function loadExample() {
    variables = [
      { name: "a", expr: "120" },
      { name: "b", expr: "a * 0.15" },
      { name: "c", expr: "a + b" },
    ];
    params.state.mode = "expr";
    params.state.expr = "c * 2";
    syncVarsToParams();
  }

  function resetAll() {
    variables = [];
    varNameDraft = "";
    varNameError = "";
    params.reset();
  }
</script>

<div class="calc-layout">
  <!-- Main Input & Evaluation Panel -->
  <div class="panel">
    <div class="toolbar">
      <div class="segmented" role="tablist" aria-label={t("calc.inputMode")}>
        <button
          type="button"
          role="tab"
          aria-selected={params.state.mode === "expr"}
          class:active={params.state.mode === "expr"}
          onclick={() => setMode("expr")}
        >
          {t("calc.mode.expr")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={params.state.mode === "num"}
          class:active={params.state.mode === "num"}
          onclick={() => setMode("num")}
        >
          {t("calc.mode.num")}
        </button>
      </div>

      <label class="prog-toggle" class:prog-active={params.state.prog}>
        <input type="checkbox" bind:checked={params.state.prog} />
        <span class="prog-switch" aria-hidden="true"></span>
        <span>{t("calc.programmerMode")}</span>
      </label>

      <div class="toolbar-spacer"></div>

      {#if params.state.expr || variables.length > 0}
        <button type="button" class="btn btn-sm btn-ghost" onclick={resetAll}>
          <Icon name="refresh" size={14} />
          <span>{t("common.reset")}</span>
        </button>
      {/if}
    </div>

    <!-- Input Box -->
    <div class="input-display-card" class:has-error={mainResult.status === "error"}>
      <div class="input-row">
        {#if params.state.mode === "num"}
          <input
            bind:this={numInputEl}
            type="number"
            step="any"
            class="calc-input mono"
            value={params.state.expr}
            oninput={(e) => (params.state.expr = e.currentTarget.value)}
            onkeydown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                saveAsVariable();
              }
            }}
            placeholder={t("calc.placeholder.num")}
            aria-label={t("calc.mode.num")}
          />
        {:else}
          <input
            bind:this={exprInputEl}
            type="text"
            autocomplete="off"
            spellcheck="false"
            class="calc-input mono"
            value={params.state.expr}
            oninput={(e) => (params.state.expr = e.currentTarget.value)}
            onkeydown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                saveAsVariable();
              }
            }}
            placeholder={t("calc.placeholder.expr")}
            aria-label={t("calc.mode.expr")}
          />
        {/if}

        {#if params.state.expr}
          <button
            type="button"
            class="icon-clear-btn"
            onclick={clearInput}
            title={t("common.clear")}
            aria-label={t("common.clear")}
          >
            <Icon name="x" size={16} />
          </button>
        {/if}
      </div>

      <!-- Result Strip -->
      <div class="result-strip">
        {#if !params.state.expr.trim()}
          <span class="result-placeholder">{t("calc.resultPlaceholder")}</span>
        {:else if mainResult.ok && mainResult.formatted !== undefined}
          <div class="result-value-wrap">
            <span class="result-eq">=</span>
            <span class="result-value mono">{mainResult.formatted}</span>
          </div>
          <div class="result-actions">
            {#if params.state.mode === "expr" && params.state.expr.trim() !== mainResult.formatted}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={applyResultToInput}
                title={t("calc.useResult")}
              >
                <span>= {t("calc.applyResult")}</span>
              </button>
            {/if}
            <CopyButton text={mainResult.formatted} />
          </div>
        {:else if mainResult.status === "incomplete"}
          <div class="result-incomplete">
            <span>{formatError(mainResult)}</span>
          </div>
        {:else}
          <div class="result-error">
            <span>{formatError(mainResult)}</span>
          </div>
        {/if}
      </div>

      {#if params.state.prog && mainRadix}
        <div class="radix-strip" aria-label={t("calc.programmerMode")}>
          <button
            type="button"
            class="radix-pill"
            class:radix-copied={copiedKey === "main-bin"}
            onclick={() => copyRadix("main-bin", mainRadix.bin)}
            title={t("calc.clickToCopy")}
          >
            <span class="radix-tag">BIN</span>
            <span class="radix-val mono">{mainRadix.bin}</span>
          </button>
          <button
            type="button"
            class="radix-pill"
            class:radix-copied={copiedKey === "main-oct"}
            onclick={() => copyRadix("main-oct", mainRadix.oct)}
            title={t("calc.clickToCopy")}
          >
            <span class="radix-tag">OCT</span>
            <span class="radix-val mono">{mainRadix.oct}</span>
          </button>
          <button
            type="button"
            class="radix-pill"
            class:radix-copied={copiedKey === "main-hex"}
            onclick={() => copyRadix("main-hex", mainRadix.hex)}
            title={t("calc.clickToCopy")}
          >
            <span class="radix-tag">HEX</span>
            <span class="radix-val mono">{mainRadix.hex}</span>
          </button>
          {#if mainRadix.truncated}
            <span class="radix-trunc-note">{t("calc.truncatedNote")}</span>
          {/if}
        </div>
      {/if}
    </div>

    <!-- Operator Bar -->
    <div class="operator-bar" role="group" aria-label={t("calc.operators")}>
      <span class="bar-label">{t("calc.operators")}</span>
      <div class="operator-keys">
        {#each OPERATORS as op}
          <button
            type="button"
            class="op-btn mono"
            onclick={() => (op.action === "wrap" ? wrapWithParens() : insertIntoExpression(op.insert ?? ""))}
            title={op.titleKey ? t(op.titleKey) : op.label}
          >
            {op.label}
          </button>
        {/each}
        <button
          type="button"
          class="op-btn op-btn-util"
          onclick={handleBackspace}
          disabled={!params.state.expr}
          title={t("calc.backspace")}
          aria-label={t("calc.backspace")}
        >
          ⌫
        </button>
        <button
          type="button"
          class="op-btn op-btn-util"
          onclick={clearInput}
          disabled={!params.state.expr}
          title={t("common.clear")}
        >
          C
        </button>
      </div>
    </div>

    <!-- Save as Variable Bar -->
    <div class="save-var-bar">
      <span class="bar-label">{t("calc.saveAsVar")}</span>
      <div class="save-var-controls">
        <div class="var-name-wrap">
          <input
            type="text"
            class="input mono var-name-input"
            autocomplete="off"
            spellcheck="false"
            placeholder={nextAutoName}
            value={varNameDraft}
            oninput={(e) => {
              varNameDraft = e.currentTarget.value;
              varNameError = "";
            }}
            onkeydown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                saveAsVariable();
              }
            }}
            aria-label={t("calc.varNamePlaceholder")}
          />
        </div>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          onclick={saveAsVariable}
          disabled={!canSaveVar}
        >
          <Icon name={savedFeedback ? "check" : "sparkles"} size={14} />
          <span>
            {#if savedFeedback}
              {t("calc.savedVar", { name: savedFeedback })}
            {:else if isUpdatingExisting}
              {t("calc.updateVarBtn", { name: targetVarName })}
            {:else}
              {t("calc.saveVarBtn", { name: targetVarName })}
            {/if}
          </span>
        </button>
      </div>
      {#if varNameError}
        <span class="var-name-err">{varNameError}</span>
      {/if}
    </div>
  </div>

  <!-- Variables Panel -->
  <div class="panel">
    <div class="vars-header">
      <div class="vars-title-row">
        <h2 class="vars-title">{t("calc.variablesTitle")}</h2>
        <span class="badge">{variables.length}</span>
      </div>
      <div class="vars-header-actions">
        {#if variables.length === 0}
          <button type="button" class="btn btn-sm" onclick={loadExample}>
            {t("calc.loadExample")}
          </button>
        {:else}
          <button type="button" class="btn btn-sm btn-ghost" onclick={clearAllVariables}>
            <Icon name="trash" size={14} />
            <span>{t("calc.clearVars")}</span>
          </button>
        {/if}
      </div>
    </div>

    {#if variables.length === 0}
      <div class="vars-empty">
        <p>{t("calc.varsEmpty")}</p>
      </div>
    {:else}
      <p class="vars-hint">{t("calc.varsHint")}</p>
      {#if params.state.prog}
        <div class="vars-table-wrap">
          <table class="vars-table">
            <thead>
              <tr>
                <th class="drag-col" aria-label={t("calc.dragReorder")}></th>
                <th>{t("calc.col.var")}</th>
                <th>{t("calc.col.expr")}</th>
                <th class="num-col">DEC</th>
                <th class="radix-col">BIN</th>
                <th class="radix-col">OCT</th>
                <th class="radix-col">HEX</th>
                <th class="actions-col">{t("calc.col.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {#each variables as variable, idx (variable.name)}
                {@const res = varResults[variable.name]}
                {@const radix = res?.ok && res.value !== undefined ? formatRadix(res.value) : null}
                <tr
                  class:var-tr-error={res?.status === "error"}
                  class:var-dragging={draggingIndex === idx}
                  class:var-drop-before={draggingIndex !== null && dragOverIndex === idx && draggingIndex > idx}
                  class:var-drop-after={draggingIndex !== null && dragOverIndex === idx && draggingIndex < idx}
                  draggable={dragReadyIndex === idx}
                  ondragstart={(e) => handleDragStart(e, idx)}
                  ondragover={(e) => handleDragOver(e, idx)}
                  ondrop={(e) => handleDrop(e, idx)}
                  ondragend={handleDragEnd}
                >
                  <td class="drag-td">
                    <span
                      class="drag-handle"
                      role="button"
                      tabindex="-1"
                      title={t("calc.dragReorder")}
                      aria-label={t("calc.dragReorder")}
                      onpointerdown={() => (dragReadyIndex = idx)}
                      onpointerup={() => (dragReadyIndex = null)}
                    >
                      <Icon name="grip-vertical" size={14} />
                    </span>
                  </td>
                  <td class="var-name-td">
                    <button
                      type="button"
                      class="var-chip mono"
                      onclick={() => insertIntoExpression(variable.name)}
                      title={t("calc.insertVarTitle", { name: variable.name })}
                    >
                      {variable.name}
                    </button>
                  </td>
                  <td class="var-expr-td">
                    <input
                      type="text"
                      class="input mono var-expr-input"
                      autocomplete="off"
                      spellcheck="false"
                      value={variable.expr}
                      oninput={(e) => updateVarExpr(idx, e.currentTarget.value)}
                      aria-label={t("calc.varExprLabel", { name: variable.name })}
                    />
                  </td>
                  <td class="num-col">
                    {#if res?.ok && res.formatted !== undefined}
                      <span class="var-val mono" title={res.formatted}>{res.formatted}</span>
                    {:else if res?.status === "incomplete"}
                      <span class="var-pending-badge" title={formatError(res)}>{formatError(res)}</span>
                    {:else if res && !res.ok}
                      <span class="var-err-badge" title={formatError(res)}>{formatError(res)}</span>
                    {/if}
                  </td>
                  <td class="radix-col">
                    {#if radix}
                      <button
                        type="button"
                        class="radix-cell-btn mono"
                        class:radix-copied={copiedKey === `var-${variable.name}-bin`}
                        onclick={() => copyRadix(`var-${variable.name}-bin`, radix.bin)}
                        title={t("calc.clickToCopy")}
                      >
                        {radix.bin}
                      </button>
                    {:else}
                      <span class="radix-dash">—</span>
                    {/if}
                  </td>
                  <td class="radix-col">
                    {#if radix}
                      <button
                        type="button"
                        class="radix-cell-btn mono"
                        class:radix-copied={copiedKey === `var-${variable.name}-oct`}
                        onclick={() => copyRadix(`var-${variable.name}-oct`, radix.oct)}
                        title={t("calc.clickToCopy")}
                      >
                        {radix.oct}
                      </button>
                    {:else}
                      <span class="radix-dash">—</span>
                    {/if}
                  </td>
                  <td class="radix-col">
                    {#if radix}
                      <button
                        type="button"
                        class="radix-cell-btn mono"
                        class:radix-copied={copiedKey === `var-${variable.name}-hex`}
                        onclick={() => copyRadix(`var-${variable.name}-hex`, radix.hex)}
                        title={t("calc.clickToCopy")}
                      >
                        {radix.hex}
                      </button>
                    {:else}
                      <span class="radix-dash">—</span>
                    {/if}
                  </td>
                  <td class="actions-col">
                    <div class="var-row-actions">
                      {#if res?.ok && res.formatted !== undefined}
                        <CopyButton text={res.formatted} variant="ghost" />
                      {/if}
                      <button
                        type="button"
                        class="btn btn-sm btn-ghost"
                        onclick={() => loadVarToInput(variable)}
                        title={t("calc.loadToInput")}
                        aria-label={t("calc.loadToInput")}
                      >
                        <Icon name="upload" size={14} />
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-ghost var-del-btn"
                        onclick={() => removeVariable(idx)}
                        title={t("calc.deleteVar")}
                        aria-label={t("calc.deleteVar")}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <div class="vars-list">
        {#each variables as variable, idx (variable.name)}
          {@const res = varResults[variable.name]}
          <div
            class="var-row"
            class:var-row-error={res?.status === "error"}
            class:var-dragging={draggingIndex === idx}
            class:var-drop-before={draggingIndex !== null && dragOverIndex === idx && draggingIndex > idx}
            class:var-drop-after={draggingIndex !== null && dragOverIndex === idx && draggingIndex < idx}
            draggable={dragReadyIndex === idx}
            ondragstart={(e) => handleDragStart(e, idx)}
            ondragover={(e) => handleDragOver(e, idx)}
            ondrop={(e) => handleDrop(e, idx)}
            ondragend={handleDragEnd}
            role="listitem"
          >
            <span
              class="drag-handle"
              role="button"
              tabindex="-1"
              title={t("calc.dragReorder")}
              aria-label={t("calc.dragReorder")}
              onpointerdown={() => (dragReadyIndex = idx)}
              onpointerup={() => (dragReadyIndex = null)}
            >
              <Icon name="grip-vertical" size={14} />
            </span>

            <button
              type="button"
              class="var-chip mono"
              onclick={() => insertIntoExpression(variable.name)}
              title={t("calc.insertVarTitle", { name: variable.name })}
            >
              {variable.name}
            </button>

            <span class="var-eq mono">=</span>

            <input
              type="text"
              class="input mono var-expr-input"
              autocomplete="off"
              spellcheck="false"
              value={variable.expr}
              oninput={(e) => updateVarExpr(idx, e.currentTarget.value)}
              aria-label={t("calc.varExprLabel", { name: variable.name })}
            />

            <div class="var-val-cell">
              {#if res?.ok && res.formatted !== undefined}
                <span class="var-arrow">→</span>
                <span class="var-val mono" title={res.formatted}>{res.formatted}</span>
              {:else if res?.status === "incomplete"}
                <span class="var-pending-badge" title={formatError(res)}>{formatError(res)}</span>
              {:else if res && !res.ok}
                <span class="var-err-badge" title={formatError(res)}>{formatError(res)}</span>
              {/if}
            </div>

            <div class="var-row-actions">
              {#if res?.ok && res.formatted !== undefined}
                <CopyButton text={res.formatted} variant="ghost" />
              {/if}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => loadVarToInput(variable)}
                title={t("calc.loadToInput")}
                aria-label={t("calc.loadToInput")}
              >
                <Icon name="upload" size={14} />
              </button>
              <button
                type="button"
                class="btn btn-sm btn-ghost var-del-btn"
                onclick={() => removeVariable(idx)}
                title={t("calc.deleteVar")}
                aria-label={t("calc.deleteVar")}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          </div>
        {/each}
      </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .calc-layout {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .prog-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 13px;
    font-weight: 500;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
    transition:
      border-color 0.15s,
      background 0.15s,
      color 0.15s;
  }

  .prog-toggle input {
    position: absolute;
    opacity: 0;
    width: 0;
    height: 0;
    pointer-events: none;
  }

  .prog-switch {
    position: relative;
    width: 30px;
    height: 17px;
    border-radius: 999px;
    background: var(--border-strong);
    transition: background 0.15s;
    flex-shrink: 0;
  }

  .prog-switch::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: var(--bg-elevated);
    box-shadow: var(--shadow-sm);
    transition: transform 0.15s;
  }

  .prog-toggle.prog-active {
    border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
    background: var(--primary-soft);
    color: var(--primary);
  }

  .prog-toggle.prog-active .prog-switch {
    background: var(--primary);
  }

  .prog-toggle.prog-active .prog-switch::after {
    transform: translateX(13px);
  }

  .radix-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .radix-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 12px;
    color: var(--text);
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .radix-pill:hover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .radix-pill.radix-copied,
  .radix-cell-btn.radix-copied {
    border-color: var(--success);
    background: var(--success-soft);
    color: var(--success);
  }

  .radix-tag {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .radix-val {
    font-size: 13px;
    font-weight: 600;
    word-break: break-all;
  }

  .radix-trunc-note {
    font-size: 11px;
    color: var(--text-muted);
  }

  .vars-table-wrap {
    width: 100%;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg);
  }

  .vars-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .vars-table th,
  .vars-table td {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
    text-align: left;
  }

  .vars-table tbody tr:last-child td {
    border-bottom: none;
  }

  .vars-table th {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    background: var(--bg-subtle);
    white-space: nowrap;
  }

  .vars-table tr.var-tr-error td {
    background: color-mix(in srgb, var(--danger-soft) 35%, transparent);
  }

  .drag-col,
  .drag-td {
    width: 1%;
    padding-left: 6px;
    padding-right: 2px;
    white-space: nowrap;
  }

  .drag-handle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 26px;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    cursor: grab;
    user-select: none;
    touch-action: none;
    transition:
      background 0.12s,
      color 0.12s;
  }

  .drag-handle:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .drag-handle:active {
    cursor: grabbing;
  }

  .var-dragging {
    opacity: 0.45;
  }

  .var-row.var-drop-before {
    box-shadow: inset 0 2px 0 0 var(--primary);
  }

  .var-row.var-drop-after {
    box-shadow: inset 0 -2px 0 0 var(--primary);
  }

  .vars-table tr.var-drop-before td {
    box-shadow: inset 0 2px 0 0 var(--primary);
  }

  .vars-table tr.var-drop-after td {
    box-shadow: inset 0 -2px 0 0 var(--primary);
  }

  .var-name-td {
    width: 1%;
    white-space: nowrap;
  }

  .var-expr-td {
    min-width: 150px;
  }

  .num-col {
    text-align: right;
    white-space: nowrap;
  }

  .radix-col {
    white-space: nowrap;
  }

  .actions-col {
    width: 1%;
    white-space: nowrap;
    text-align: right;
  }

  .radix-cell-btn {
    border: 1px solid transparent;
    background: transparent;
    padding: 2px 6px;
    margin: -2px -6px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    color: var(--text-secondary);
    transition:
      background 0.12s,
      color 0.12s,
      border-color 0.12s;
  }

  .radix-cell-btn:hover {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: color-mix(in srgb, var(--primary) 30%, transparent);
  }

  .radix-dash {
    color: var(--text-muted);
  }

  .input-display-card {
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    padding: 12px 14px;
    transition:
      border-color 0.15s,
      box-shadow 0.15s;
  }

  .input-display-card:focus-within {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .input-display-card.has-error {
    border-color: var(--danger);
  }

  .input-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .calc-input {
    width: 100%;
    border: none;
    background: transparent;
    font-size: 20px;
    font-weight: 500;
    color: var(--text);
    padding: 4px 0;
    outline: none;
  }

  .calc-input::placeholder {
    color: var(--text-muted);
    font-weight: 400;
    font-size: 16px;
  }

  .icon-clear-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 999px;
    border: none;
    background: transparent;
    color: var(--text-muted);
    flex-shrink: 0;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .icon-clear-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .result-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px dashed var(--border);
    min-height: 36px;
  }

  .result-placeholder {
    font-size: 13px;
    color: var(--text-muted);
  }

  .result-value-wrap {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    overflow-x: auto;
  }

  .result-eq {
    font-size: 18px;
    color: var(--text-muted);
    font-weight: 600;
  }

  .result-value {
    font-size: 24px;
    font-weight: 700;
    color: var(--primary);
    line-height: 1.2;
    word-break: break-all;
  }

  .result-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .result-incomplete {
    font-size: 13px;
    color: var(--text-muted);
  }

  .result-error {
    font-size: 13px;
    color: var(--danger);
  }

  .operator-bar,
  .save-var-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 12px;
  }

  .bar-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    min-width: 68px;
  }

  .operator-keys {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .op-btn {
    min-width: 38px;
    height: 34px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 15px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition:
      background 0.12s,
      border-color 0.12s,
      transform 0.06s;
  }

  .op-btn:hover:not(:disabled) {
    background: var(--bg-subtle);
    border-color: var(--primary);
    color: var(--primary);
  }

  .op-btn:active:not(:disabled) {
    transform: translateY(1px);
  }

  .op-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .op-btn-util {
    font-size: 13px;
    color: var(--text-secondary);
    background: var(--bg-subtle);
  }

  .save-var-bar {
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .save-var-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .var-name-wrap {
    width: 120px;
  }

  .var-name-input {
    padding: 5px 9px;
    font-size: 13px;
  }

  .var-name-err {
    font-size: 12px;
    color: var(--danger);
  }

  /* Variables Panel */
  .vars-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 8px;
  }

  .vars-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .vars-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .vars-hint {
    margin: 0 0 12px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .vars-empty {
    padding: 20px 12px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
    background: var(--bg);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-md);
  }

  .vars-empty p {
    margin: 0;
  }

  .vars-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .var-row {
    display: grid;
    grid-template-columns: auto auto auto minmax(140px, 1fr) minmax(100px, auto) auto;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    transition: border-color 0.15s;
  }

  .var-row:hover {
    border-color: var(--border-strong);
  }

  .var-row-error {
    border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
  }

  .var-chip {
    min-width: 34px;
    padding: 4px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent);
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 700;
    font-size: 13px;
    text-align: center;
    transition:
      background 0.15s,
      transform 0.06s;
  }

  .var-chip:hover {
    background: color-mix(in srgb, var(--primary) 22%, transparent);
  }

  .var-chip:active {
    transform: translateY(1px);
  }

  .var-eq {
    color: var(--text-muted);
    font-weight: 600;
  }

  .var-expr-input {
    padding: 5px 9px;
    font-size: 13px;
    background: var(--bg-elevated);
  }

  .var-val-cell {
    display: flex;
    align-items: center;
    gap: 6px;
    justify-content: flex-end;
    min-width: 0;
  }

  .var-arrow {
    color: var(--text-muted);
    font-size: 12px;
  }

  .var-val {
    font-weight: 700;
    font-size: 14px;
    color: var(--text);
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .var-pending-badge {
    font-size: 12px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 2px 8px;
    border-radius: var(--radius-sm);
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .var-err-badge {
    font-size: 12px;
    color: var(--danger);
    background: var(--danger-soft);
    padding: 2px 8px;
    border-radius: var(--radius-sm);
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .var-row-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .var-del-btn:hover {
    color: var(--danger);
    background: var(--danger-soft);
  }

  @media (max-width: 680px) {
    .var-row {
      grid-template-columns: auto auto auto 1fr;
    }

    .var-val-cell {
      grid-column: 1 / 4;
      justify-content: flex-start;
    }

    .var-row-actions {
      justify-content: flex-end;
    }
  }
</style>

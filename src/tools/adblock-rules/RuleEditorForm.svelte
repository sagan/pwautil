<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    detectRuleFormat,
    getRuleFormatCompatibility,
    isValidDomain,
    parseRules,
    serializeRuleToUblock,
  } from "./engine";
  import {
    FORMAT_LIST,
    POPULAR_REDIRECTS,
    POPULAR_SCRIPTLETS,
    RESOURCE_TYPES,
    createEmptyNetworkOptions,
    type CosmeticKind,
    type FilterRule,
    type NetworkMatchType,
    type PartyOption,
  } from "./types";

  interface Props {
    rule: FilterRule;
    onchange: (updated: FilterRule) => void;
    ondelete: () => void;
    onduplicate: () => void;
  }

  let { rule, onchange, ondelete, onduplicate }: Props = $props();

  let rawEditText = $state("");
  let rawEditMode = $state(false);
  let showAdvanced = $state(false);

  let serializedUblock = $derived(serializeRuleToUblock(rule));
  let compatibility = $derived(getRuleFormatCompatibility(rule));

  let hasAdvancedValues = $derived.by(() => {
    const o = rule.network?.options;
    if (!o) return false;
    return Boolean(
      o.redirect ||
        o.redirectRule ||
        o.removeparam ||
        o.csp ||
        o.permissions ||
        o.replace ||
        o.header ||
        o.method ||
        o.dnstype ||
        o.dnsrewrite ||
        o.client ||
        o.toDomains.length > 0 ||
        o.denyallow.length > 0 ||
        o.customOptions.length > 0,
    );
  });

  // Auto-open advanced section if the selected rule uses advanced modifiers
  $effect(() => {
    void rule.id;
    rawEditMode = false;
    showAdvanced = hasAdvancedValues;
  });

  type EditorCategory = "network" | "hide" | "scriptlet" | "html" | "comment" | "raw";

  let activeCategory = $derived.by((): EditorCategory => {
    if (rule.kind === "network") return "network";
    if (rule.kind === "cosmetic") return rule.cosmetic?.cosmeticKind ?? "hide";
    if (rule.kind === "comment") return "comment";
    return "raw";
  });

  function emit(next: FilterRule) {
    onchange(next);
  }

  function switchCategory(cat: EditorCategory) {
    if (cat === activeCategory) return;
    if (cat === "network") {
      emit({
        ...rule,
        kind: "network",
        network: rule.network ?? {
          isException: false,
          matchType: "domain",
          pattern: "ads.example.com",
          separatorEnd: true,
          anchorEnd: false,
          options: createEmptyNetworkOptions(),
        },
      });
    } else if (cat === "hide" || cat === "scriptlet" || cat === "html") {
      const existing = rule.cosmetic;
      emit({
        ...rule,
        kind: "cosmetic",
        cosmetic: {
          cosmeticKind: cat as CosmeticKind,
          isException: existing?.isException ?? false,
          domains: existing?.domains ?? [],
          selector:
            cat === "hide"
              ? existing?.selector || ".ad-banner"
              : cat === "html"
                ? existing?.selector || "script:has-text(adblock)"
                : "",
          scriptletName: cat === "scriptlet" ? existing?.scriptletName || "set-constant" : existing?.scriptletName || "",
          scriptletArgs: cat === "scriptlet" ? (existing?.scriptletArgs?.length ? existing.scriptletArgs : ["adblockDetected", "false"]) : [],
        },
      });
    } else if (cat === "comment") {
      emit({
        ...rule,
        kind: "comment",
        commentText: rule.commentText ?? serializedUblock.replace(/^[!#]\s*/, ""),
      });
    } else {
      emit({
        ...rule,
        kind: "raw",
        rawText: rule.rawText ?? serializedUblock,
      });
    }
  }

  function updateNetwork(patch: Partial<NonNullable<FilterRule["network"]>>) {
    const current = rule.network ?? {
      isException: false,
      matchType: "domain" as NetworkMatchType,
      pattern: "",
      separatorEnd: true,
      anchorEnd: false,
      options: createEmptyNetworkOptions(),
    };
    emit({
      ...rule,
      kind: "network",
      network: { ...current, ...patch },
    });
  }

  function updateNetworkOptions(patch: Partial<NonNullable<FilterRule["network"]>["options"]>) {
    const current = rule.network ?? {
      isException: false,
      matchType: "domain" as NetworkMatchType,
      pattern: "",
      separatorEnd: true,
      anchorEnd: false,
      options: createEmptyNetworkOptions(),
    };
    emit({
      ...rule,
      kind: "network",
      network: {
        ...current,
        options: { ...current.options, ...patch },
      },
    });
  }

  function updateCosmetic(patch: Partial<NonNullable<FilterRule["cosmetic"]>>) {
    const current = rule.cosmetic ?? {
      cosmeticKind: "hide" as CosmeticKind,
      isException: false,
      domains: [],
      selector: "",
      scriptletName: "",
      scriptletArgs: [],
    };
    emit({
      ...rule,
      kind: "cosmetic",
      cosmetic: { ...current, ...patch },
    });
  }

  /** Tri-state cycle for resource types: none -> include -> negate -> none */
  function cycleResourceType(typeId: string) {
    const opts = rule.network?.options;
    if (!opts) return;
    const isIncluded = opts.types.includes(typeId);
    const isNegated = opts.negatedTypes.includes(typeId);

    if (!isIncluded && !isNegated) {
      updateNetworkOptions({ types: [...opts.types, typeId] });
    } else if (isIncluded) {
      updateNetworkOptions({
        types: opts.types.filter((x) => x !== typeId),
        negatedTypes: [...opts.negatedTypes, typeId],
      });
    } else {
      updateNetworkOptions({
        negatedTypes: opts.negatedTypes.filter((x) => x !== typeId),
      });
    }
  }

  function parseDomainListInput(raw: string): string[] {
    return raw
      .split(/[|,\s]+/)
      .map((d) => d.trim())
      .filter(Boolean);
  }

  function startRawEdit() {
    rawEditText = serializedUblock;
    rawEditMode = true;
  }

  function applyRawEdit() {
    const trimmed = rawEditText.trim();
    if (!trimmed) {
      rawEditMode = false;
      return;
    }
    const fmt = detectRuleFormat(trimmed);
    const parsed = parseRules(trimmed, fmt);
    if (parsed.length > 0) {
      emit({
        ...parsed[0],
        id: rule.id,
        enabled: rule.enabled,
      });
    }
    rawEditMode = false;
  }

  function appendSelectorSnippet(snippet: string) {
    const current = rule.cosmetic?.selector ?? "";
    updateCosmetic({ selector: `${current}${snippet}` });
  }

  function updateScriptletArg(index: number, value: string) {
    const args = [...(rule.cosmetic?.scriptletArgs ?? [])];
    args[index] = value;
    updateCosmetic({ scriptletArgs: args });
  }

  function addScriptletArg() {
    const args = [...(rule.cosmetic?.scriptletArgs ?? []), ""];
    updateCosmetic({ scriptletArgs: args });
  }

  function removeScriptletArg(index: number) {
    const args = (rule.cosmetic?.scriptletArgs ?? []).filter((_, i) => i !== index);
    updateCosmetic({ scriptletArgs: args });
  }

  let domainWarning = $derived.by(() => {
    if (rule.kind !== "network" || !rule.network) return "";
    if (rule.network.matchType !== "domain") return "";
    const p = rule.network.pattern.trim();
    if (!p) return "";
    if (p.includes("/") || p.includes("*") || !isValidDomain(p)) {
      return t("adblock.domainPatternHint");
    }
    return "";
  });
</script>

<div class="editor-form">
  <!-- Live Preview & Actions Header -->
  <div class="preview-card">
    <div class="preview-top">
      <label class="checkbox-label">
        <input
          type="checkbox"
          checked={rule.enabled}
          onchange={(e) => emit({ ...rule, enabled: (e.currentTarget as HTMLInputElement).checked })}
        />
        <span>{rule.enabled ? t("adblock.enabled") : t("adblock.disabled")}</span>
      </label>

      <div class="preview-actions">
        <button type="button" class="btn btn-sm btn-ghost" onclick={startRawEdit} title={t("adblock.parseRawLine")}>
          <Icon name="code" size={14} />
          <span>{t("adblock.parseRawLine")}</span>
        </button>
        <CopyButton text={serializedUblock} />
        <button type="button" class="btn btn-sm btn-ghost" onclick={onduplicate} title={t("adblock.duplicate")}>
          <Icon name="copy" size={14} />
        </button>
        <button type="button" class="btn btn-sm btn-danger" onclick={ondelete} title={t("adblock.deleteRule")}>
          <Icon name="trash" size={14} />
        </button>
      </div>
    </div>

    {#if rawEditMode}
      <div class="raw-parse-row">
        <input
          type="text"
          class="input mono"
          bind:value={rawEditText}
          placeholder="||ads.example.com^$script,3p,domain=news.com"
          onkeydown={(e) => {
            if (e.key === "Enter") applyRawEdit();
            if (e.key === "Escape") rawEditMode = false;
          }}
        />
        <button type="button" class="btn btn-sm btn-primary" onclick={applyRawEdit}>{t("adblock.apply")}</button>
        <button type="button" class="btn btn-sm" onclick={() => (rawEditMode = false)}>{t("adblock.cancel")}</button>
      </div>
    {:else}
      <div class="preview-code mono" class:is-disabled={!rule.enabled}>
        {serializedUblock || "—"}
      </div>
    {/if}

    <div class="compat-row">
      <span class="compat-label">{t("adblock.compatibleFormats")}:</span>
      {#each FORMAT_LIST as fmt}
        <span
          class="compat-pill"
          class:compat-ok={compatibility[fmt.id]}
          class:compat-no={!compatibility[fmt.id]}
        >
          {fmt.shortLabel}
        </span>
      {/each}
    </div>
  </div>

  <!-- Rule Category Selector -->
  <div class="form-section">
    <div class="field-label">{t("adblock.ruleType")}</div>
    <div class="category-pills">
      <button
        type="button"
        class="pill-btn"
        class:active={activeCategory === "network"}
        onclick={() => switchCategory("network")}
      >
        {t("adblock.kind.network")}
      </button>
      <button
        type="button"
        class="pill-btn"
        class:active={activeCategory === "hide"}
        onclick={() => switchCategory("hide")}
      >
        {t("adblock.kind.hide")}
      </button>
      <button
        type="button"
        class="pill-btn"
        class:active={activeCategory === "scriptlet"}
        onclick={() => switchCategory("scriptlet")}
      >
        {t("adblock.kind.scriptlet")}
      </button>
      <button
        type="button"
        class="pill-btn"
        class:active={activeCategory === "html"}
        onclick={() => switchCategory("html")}
      >
        {t("adblock.kind.html")}
      </button>
      <button
        type="button"
        class="pill-btn"
        class:active={activeCategory === "comment"}
        onclick={() => switchCategory("comment")}
      >
        {t("adblock.kind.comment")}
      </button>
    </div>
  </div>

  {#if rule.kind === "network" && rule.network}
    {@const net = rule.network}
    {@const opts = net.options}

    <!-- Action + Match Type -->
    <div class="form-grid-2">
      <div class="field-group">
        <span class="field-label">{t("adblock.action")}</span>
        <div class="segmented full-seg">
          <button
            type="button"
            class:active={!net.isException}
            onclick={() => updateNetwork({ isException: false })}
          >
            {t("adblock.action.block")}
          </button>
          <button
            type="button"
            class:active={net.isException}
            onclick={() => updateNetwork({ isException: true })}
          >
            {t("adblock.action.allow")} (@@)
          </button>
        </div>
      </div>

      <div class="field-group">
        <label class="field-label" for="match-type-select">{t("adblock.matchType")}</label>
        <select
          id="match-type-select"
          class="select"
          value={net.matchType}
          onchange={(e) => {
            const mt = (e.currentTarget as HTMLSelectElement).value as NetworkMatchType;
            updateNetwork({
              matchType: mt,
              separatorEnd: mt === "domain" ? true : net.separatorEnd,
            });
          }}
        >
          <option value="domain">{t("adblock.match.domain")} (||domain^)</option>
          <option value="url-start">{t("adblock.match.urlStart")} (|https://...)</option>
          <option value="substring">{t("adblock.match.substring")} (*ads*)</option>
          <option value="regex">{t("adblock.match.regex")} (/regex/)</option>
        </select>
      </div>
    </div>

    <!-- Pattern / Domain Input -->
    <div class="field-group">
      <label class="field-label" for="rule-pattern-input">
        {net.matchType === "domain" ? t("adblock.domainLabel") : t("adblock.patternLabel")}
      </label>
      <input
        id="rule-pattern-input"
        type="text"
        class="input mono"
        value={net.pattern}
        placeholder={net.matchType === "domain"
          ? "ads.example.com"
          : net.matchType === "regex"
            ? "^https?:\\/\\/ads\\..*"
            : "https://example.com/ads/*"}
        oninput={(e) => updateNetwork({ pattern: (e.currentTarget as HTMLInputElement).value })}
      />
      {#if domainWarning}
        <span class="field-hint warning">{domainWarning}</span>
      {/if}

      {#if net.matchType !== "regex"}
        <div class="anchor-checks">
          <label class="checkbox-label">
            <input
              type="checkbox"
              checked={net.separatorEnd}
              onchange={(e) => updateNetwork({ separatorEnd: (e.currentTarget as HTMLInputElement).checked })}
            />
            <span>{t("adblock.separatorEnd")} (<code>^</code>)</span>
          </label>
          <label class="checkbox-label">
            <input
              type="checkbox"
              checked={net.anchorEnd}
              onchange={(e) => updateNetwork({ anchorEnd: (e.currentTarget as HTMLInputElement).checked })}
            />
            <span>{t("adblock.anchorEnd")} (<code>|</code>)</span>
          </label>
        </div>
      {/if}
    </div>

    <!-- Party & Resource Types -->
    <div class="form-section">
      <div class="field-header">
        <span class="field-label">{t("adblock.party")}</span>
      </div>
      <div class="segmented">
        {#each [
          { value: "", label: t("adblock.party.any") },
          { value: "3p", label: t("adblock.party.third") },
          { value: "1p", label: t("adblock.party.first") },
        ] as p}
          <button
            type="button"
            class:active={opts.party === p.value}
            onclick={() => updateNetworkOptions({ party: p.value as PartyOption })}
          >
            {p.label}
          </button>
        {/each}
      </div>
    </div>

    <div class="form-section">
      <div class="field-header">
        <span class="field-label">{t("adblock.resourceTypes")}</span>
        <span class="field-hint">{t("adblock.resourceTypesHint")}</span>
      </div>
      <div class="chip-grid">
        {#each RESOURCE_TYPES as rt}
          {@const included = opts.types.includes(rt.id)}
          {@const negated = opts.negatedTypes.includes(rt.id)}
          <button
            type="button"
            class="type-chip"
            class:is-included={included}
            class:is-negated={negated}
            onclick={() => cycleResourceType(rt.id)}
          >
            {#if negated}~{/if}{rt.label}
          </button>
        {/each}
      </div>
    </div>

    <!-- Origin Domains (domain=) -->
    <div class="field-group">
      <label class="field-label" for="opt-domains">{t("adblock.scopeDomains")} (<code>domain=</code>)</label>
      <input
        id="opt-domains"
        type="text"
        class="input mono"
        value={opts.domains.join("|")}
        placeholder="example.com|~safe.example.com"
        oninput={(e) => updateNetworkOptions({ domains: parseDomainListInput((e.currentTarget as HTMLInputElement).value) })}
      />
      <span class="field-hint">{t("adblock.scopeDomainsHint")}</span>
    </div>

    <!-- Behavior Flags -->
    <div class="form-section">
      <span class="field-label">{t("adblock.flags")}</span>
      <div class="flags-grid">
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.important} onchange={(e) => updateNetworkOptions({ important: e.currentTarget.checked })} />
          <span><code>important</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.matchCase} onchange={(e) => updateNetworkOptions({ matchCase: e.currentTarget.checked })} />
          <span><code>match-case</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.badfilter} onchange={(e) => updateNetworkOptions({ badfilter: e.currentTarget.checked })} />
          <span><code>badfilter</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.all} onchange={(e) => updateNetworkOptions({ all: e.currentTarget.checked })} />
          <span><code>all</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.strict1p} onchange={(e) => updateNetworkOptions({ strict1p: e.currentTarget.checked })} />
          <span><code>strict1p</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.strict3p} onchange={(e) => updateNetworkOptions({ strict3p: e.currentTarget.checked })} />
          <span><code>strict3p</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.cname} onchange={(e) => updateNetworkOptions({ cname: e.currentTarget.checked })} />
          <span><code>cname</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.ghide} onchange={(e) => updateNetworkOptions({ ghide: e.currentTarget.checked })} />
          <span><code>ghide</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.ehide} onchange={(e) => updateNetworkOptions({ ehide: e.currentTarget.checked })} />
          <span><code>ehide</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.shide} onchange={(e) => updateNetworkOptions({ shide: e.currentTarget.checked })} />
          <span><code>shide</code></span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" checked={opts.popunder} onchange={(e) => updateNetworkOptions({ popunder: e.currentTarget.checked })} />
          <span><code>popunder</code></span>
        </label>
      </div>
    </div>

    <!-- Advanced Modifiers Collapsible -->
    <div class="advanced-box">
      <button
        type="button"
        class="advanced-toggle"
        onclick={() => (showAdvanced = !showAdvanced)}
      >
        <span>{t("adblock.advancedOptions")}</span>
        {#if hasAdvancedValues}
          <span class="badge badge-primary">{t("adblock.configured")}</span>
        {/if}
        <span class="toolbar-spacer"></span>
        <span class="chevron-wrap" class:rotated={showAdvanced}>
          <Icon name="chevron-down" size={15} />
        </span>
      </button>

      {#if showAdvanced}
        <div class="advanced-body">
          <div class="form-grid-2">
            <div class="field-group">
              <label class="field-label" for="opt-redirect"><code>redirect=</code></label>
              <input
                id="opt-redirect"
                type="text"
                class="input mono"
                list="ubo-redirects-list"
                value={opts.redirect}
                placeholder="noopjs / 1x1.gif"
                oninput={(e) => updateNetworkOptions({ redirect: e.currentTarget.value })}
              />
              <datalist id="ubo-redirects-list">
                {#each POPULAR_REDIRECTS as r}
                  <option value={r}></option>
                {/each}
              </datalist>
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-redirect-rule"><code>redirect-rule=</code></label>
              <input
                id="opt-redirect-rule"
                type="text"
                class="input mono"
                list="ubo-redirects-list"
                value={opts.redirectRule}
                placeholder="noopjs"
                oninput={(e) => updateNetworkOptions({ redirectRule: e.currentTarget.value })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-removeparam"><code>removeparam=</code></label>
              <input
                id="opt-removeparam"
                type="text"
                class="input mono"
                value={opts.removeparam}
                placeholder="utm_source / /^utm_/"
                oninput={(e) => updateNetworkOptions({ removeparam: e.currentTarget.value })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-csp"><code>csp=</code></label>
              <input
                id="opt-csp"
                type="text"
                class="input mono"
                value={opts.csp}
                placeholder="script-src 'self'"
                oninput={(e) => updateNetworkOptions({ csp: e.currentTarget.value })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-to"><code>to=</code></label>
              <input
                id="opt-to"
                type="text"
                class="input mono"
                value={opts.toDomains.join("|")}
                placeholder="target.com|~allow.target.com"
                oninput={(e) => updateNetworkOptions({ toDomains: parseDomainListInput(e.currentTarget.value) })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-denyallow"><code>denyallow=</code></label>
              <input
                id="opt-denyallow"
                type="text"
                class="input mono"
                value={opts.denyallow.join("|")}
                placeholder="safe1.com|safe2.com"
                oninput={(e) => updateNetworkOptions({ denyallow: parseDomainListInput(e.currentTarget.value) })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-header"><code>header=</code></label>
              <input
                id="opt-header"
                type="text"
                class="input mono"
                value={opts.header}
                placeholder="content-type:text/html"
                oninput={(e) => updateNetworkOptions({ header: e.currentTarget.value })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-method"><code>method=</code></label>
              <input
                id="opt-method"
                type="text"
                class="input mono"
                value={opts.method}
                placeholder="get|post"
                oninput={(e) => updateNetworkOptions({ method: e.currentTarget.value })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-permissions"><code>permissions=</code></label>
              <input
                id="opt-permissions"
                type="text"
                class="input mono"
                value={opts.permissions}
                placeholder="autoplay=()"
                oninput={(e) => updateNetworkOptions({ permissions: e.currentTarget.value })}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="opt-replace"><code>replace=</code></label>
              <input
                id="opt-replace"
                type="text"
                class="input mono"
                value={opts.replace}
                placeholder="/ads/none/g"
                oninput={(e) => updateNetworkOptions({ replace: e.currentTarget.value })}
              />
            </div>
          </div>

          <!-- AdGuard Home DNS Modifiers -->
          <div class="sub-divider">{t("adblock.adguardDnsOptions")}</div>
          <div class="form-grid-3">
            <div class="field-group">
              <label class="field-label" for="opt-dnstype"><code>dnstype=</code></label>
              <input
                id="opt-dnstype"
                type="text"
                class="input mono"
                value={opts.dnstype}
                placeholder="AAAA|HTTPS"
                oninput={(e) => updateNetworkOptions({ dnstype: e.currentTarget.value })}
              />
            </div>
            <div class="field-group">
              <label class="field-label" for="opt-dnsrewrite"><code>dnsrewrite=</code></label>
              <input
                id="opt-dnsrewrite"
                type="text"
                class="input mono"
                value={opts.dnsrewrite}
                placeholder="NOERROR;A;127.0.0.1"
                oninput={(e) => updateNetworkOptions({ dnsrewrite: e.currentTarget.value })}
              />
            </div>
            <div class="field-group">
              <label class="field-label" for="opt-client"><code>client=</code></label>
              <input
                id="opt-client"
                type="text"
                class="input mono"
                value={opts.client}
                placeholder="192.168.1.0/24"
                oninput={(e) => updateNetworkOptions({ client: e.currentTarget.value })}
              />
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="opt-custom">{t("adblock.customOptions")}</label>
            <input
              id="opt-custom"
              type="text"
              class="input mono"
              value={opts.customOptions.join(",")}
              placeholder="opt1,opt2=val"
              oninput={(e) =>
                updateNetworkOptions({
                  customOptions: e.currentTarget.value
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                })}
            />
          </div>
        </div>
      {/if}
    </div>
  {:else if rule.kind === "cosmetic" && rule.cosmetic}
    {@const cos = rule.cosmetic}

    <div class="field-group">
      <span class="field-label">{t("adblock.action")}</span>
      <div class="segmented">
        <button
          type="button"
          class:active={!cos.isException}
          onclick={() => updateCosmetic({ isException: false })}
        >
          {t("adblock.cosmetic.apply")} (##)
        </button>
        <button
          type="button"
          class:active={cos.isException}
          onclick={() => updateCosmetic({ isException: true })}
        >
          {t("adblock.cosmetic.exception")} (#@#)
        </button>
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="cos-domains">{t("adblock.cosmeticDomains")}</label>
      <input
        id="cos-domains"
        type="text"
        class="input mono"
        value={cos.domains.join(",")}
        placeholder="example.com, ~sub.example.com"
        oninput={(e) =>
          updateCosmetic({
            domains: e.currentTarget.value
              .split(",")
              .map((d) => d.trim())
              .filter(Boolean),
          })}
      />
      <span class="field-hint">{t("adblock.cosmeticDomainsHint")}</span>
    </div>

    {#if cos.cosmeticKind === "scriptlet"}
      <div class="field-group">
        <label class="field-label" for="scriptlet-name">{t("adblock.scriptletName")}</label>
        <input
          id="scriptlet-name"
          type="text"
          class="input mono"
          list="ubo-scriptlets-list"
          value={cos.scriptletName}
          placeholder="set-constant"
          oninput={(e) => updateCosmetic({ scriptletName: e.currentTarget.value })}
        />
        <datalist id="ubo-scriptlets-list">
          {#each POPULAR_SCRIPTLETS as sc}
            <option value={sc}></option>
          {/each}
        </datalist>
      </div>

      <div class="field-group">
        <div class="field-header">
          <span class="field-label">{t("adblock.scriptletArgs")}</span>
          <button type="button" class="btn btn-sm" onclick={addScriptletArg}>
            <Icon name="plus" size={13} />
            <span>{t("adblock.addArg")}</span>
          </button>
        </div>
        {#if cos.scriptletArgs.length === 0}
          <div class="field-hint">{t("adblock.noArgs")}</div>
        {:else}
          <div class="args-list">
            {#each cos.scriptletArgs as arg, i}
              <div class="arg-row">
                <span class="arg-idx">#{i + 1}</span>
                <input
                  type="text"
                  class="input mono"
                  value={arg}
                  placeholder={`arg${i + 1}`}
                  oninput={(e) => updateScriptletArg(i, e.currentTarget.value)}
                />
                <button type="button" class="btn btn-sm btn-ghost" onclick={() => removeScriptletArg(i)}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      <div class="field-group">
        <label class="field-label" for="cos-selector">
          {cos.cosmeticKind === "html" ? t("adblock.htmlSelector") : t("adblock.cssSelector")}
        </label>
        <textarea
          id="cos-selector"
          class="textarea mono selector-area"
          value={cos.selector}
          placeholder={cos.cosmeticKind === "html" ? "script:has-text(ads)" : ".ad-banner, #promo-modal"}
          oninput={(e) => updateCosmetic({ selector: e.currentTarget.value })}
        ></textarea>
        {#if cos.cosmeticKind === "hide"}
          <div class="snippet-row">
            <span class="field-hint">{t("adblock.quickSnippets")}:</span>
            {#each [":has()", ":has-text()", ":style()", ":remove()", ":upward(1)"] as sn}
              <button type="button" class="snippet-btn mono" onclick={() => appendSelectorSnippet(sn)}>
                {sn}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  {:else if rule.kind === "comment"}
    <div class="field-group">
      <label class="field-label" for="comment-text">{t("adblock.commentText")}</label>
      <input
        id="comment-text"
        type="text"
        class="input"
        value={rule.commentText ?? ""}
        placeholder="Title: My Filter List"
        oninput={(e) => emit({ ...rule, commentText: e.currentTarget.value })}
      />
    </div>
  {:else}
    <div class="field-group">
      <label class="field-label" for="raw-text">{t("adblock.rawLine")}</label>
      <input
        id="raw-text"
        type="text"
        class="input mono"
        value={rule.rawText ?? ""}
        oninput={(e) => emit({ ...rule, rawText: e.currentTarget.value })}
      />
    </div>
  {/if}
</div>

<style>
  .editor-form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .preview-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .preview-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .preview-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .preview-code {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 9px 11px;
    word-break: break-all;
    color: var(--text);
    line-height: 1.45;
  }

  .preview-code.is-disabled {
    opacity: 0.55;
    text-decoration: line-through;
  }

  .raw-parse-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .compat-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
  }

  .compat-label {
    color: var(--text-muted);
    margin-right: 2px;
  }

  .compat-pill {
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }

  .compat-ok {
    background: var(--success-soft);
    color: var(--success);
  }

  .compat-no {
    background: var(--bg-subtle);
    color: var(--text-muted);
    opacity: 0.6;
  }

  .form-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .category-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pill-btn {
    padding: 5px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    transition: all 0.15s;
  }

  .pill-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .pill-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .form-grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .form-grid-3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }

  @media (max-width: 640px) {
    .form-grid-2,
    .form-grid-3 {
      grid-template-columns: 1fr;
    }
  }

  .full-seg {
    display: flex;
    width: 100%;
  }

  .full-seg button {
    flex: 1;
  }

  .anchor-checks {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 4px;
  }

  .field-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .field-hint.warning {
    color: var(--warning);
  }

  .chip-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .type-chip {
    padding: 4px 9px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: 12px;
    transition: all 0.12s;
  }

  .type-chip:hover {
    background: var(--bg-subtle);
  }

  .type-chip.is-included {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .type-chip.is-negated {
    background: var(--danger-soft);
    border-color: var(--danger);
    color: var(--danger);
    font-weight: 600;
  }

  .flags-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 14px;
    padding: 8px 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .advanced-box {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg);
  }

  .advanced-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 9px 12px;
    border: none;
    background: var(--bg-subtle);
    color: var(--text);
    font-weight: 600;
    font-size: 13px;
    text-align: left;
  }

  .chevron-wrap {
    display: inline-flex;
    transition: transform 0.15s;
  }

  .chevron-wrap.rotated {
    transform: rotate(180deg);
  }

  .advanced-body {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .sub-divider {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    border-top: 1px solid var(--border);
    padding-top: 10px;
  }

  .selector-area {
    min-height: 84px;
  }

  .snippet-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
  }

  .snippet-btn {
    padding: 2px 7px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 11px;
  }

  .snippet-btn:hover {
    color: var(--primary);
    border-color: var(--primary);
  }

  .args-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .arg-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .arg-idx {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
    min-width: 24px;
  }

  code {
    font-family: var(--font-mono);
    font-size: 12px;
  }
</style>

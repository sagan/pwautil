<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import type { WordlistId } from "../uuid-password/wordlists";
  import {
    MAC_PRESETS,
    NUMBER_PRESETS,
    createCryptoSeed,
    createPrng,
    generateHostname,
    generateIpv6,
    generateMac,
    generateNumbers,
    generatePrivateIpv4,
    generateUsername,
    parseMacPrefix,
    type HostnameSeparator,
    type HostnameSuffix,
    type Ipv4OutputMode,
    type Ipv4RangeId,
    type Ipv6LlaIidMode,
    type Ipv6Mode,
    type Ipv6UlaScope,
    type MacPresetId,
    type MacSeparator,
    type NumberPresetId,
    type UsernameSeparator,
  } from "./generators";

  type TabId = "mac" | "ipv6" | "username" | "ipv4" | "number" | "hostname";

  const params = createToolParams({
    tab: "mac",
    count: 5,
    seed: "",
    // MAC options
    macPreset: "kvm",
    macPrefix: "",
    macSep: "colon",
    macUpper: false,
    // IPv6 options
    ipv6Mode: "ula",
    ipv6UlaScope: "prefix48",
    ipv6LlaIid: "random",
    ipv6Compressed: true,
    ipv6Cidr: false,
    // Username options
    userWordlist: "eff-large",
    userWords: 1,
    userCap: true,
    userNum: true,
    userDigits: 4,
    userSep: "none",
    // Private IPv4 options
    ipv4Range: "rfc1918-10",
    ipv4Mode: "host",
    // Number / Port options
    numPreset: "port-dynamic",
    numMin: 49152,
    numMax: 65535,
    numFloat: false,
    numDecimals: 2,
    numUnique: true,
    numHex: false,
    // Hostname options
    hostPrefix: "",
    hostWords: 2,
    hostSuffix: "hex4",
    hostSep: "hyphen",
  });

  // If mounted with a seed already in URL (e.g. restored from history or shared link),
  // preserve it on the initial render instead of overwriting with a new seed.
  const restoredInitialSeed = params.state.seed.trim().length > 0;
  let hasInitialized = false;
  let skipNextEffect = false;

  let items = $state<string[]>([]);
  let viewMode = $state<"list" | "text">("list");

  let output = $derived(items.join("\n"));

  let macPrefixValidation = $derived(
    params.state.tab === "mac" && params.state.macPreset === "custom"
      ? parseMacPrefix(params.state.macPrefix)
      : { hex: "" },
  );

  function getActiveTab(): TabId {
    const tab = params.state.tab;
    if (
      tab === "mac" ||
      tab === "ipv6" ||
      tab === "username" ||
      tab === "ipv4" ||
      tab === "number" ||
      tab === "hostname"
    ) {
      return tab;
    }
    return "mac";
  }

  function buildHistoryMeta(tab: TabId, count: number, list: string[]) {
    const preview = list.slice(0, 4).join("\n");
    switch (tab) {
      case "mac": {
        const preset =
          params.state.macPreset === "custom"
            ? params.state.macPrefix.trim() || "custom"
            : params.state.macPreset;
        return {
          summary: `MAC (${preset}) × ${count}`,
          inputPreview: `preset=${preset}, sep=${params.state.macSep}, count=${count}`,
          outputPreview: preview,
        };
      }
      case "ipv6": {
        const modeLabel =
          params.state.ipv6Mode === "ula"
            ? `ULA ${params.state.ipv6UlaScope}`
            : `LLA ${params.state.ipv6LlaIid}`;
        return {
          summary: `IPv6 ${modeLabel} × ${count}`,
          inputPreview: `mode=${params.state.ipv6Mode}, compressed=${params.state.ipv6Compressed}, count=${count}`,
          outputPreview: preview,
        };
      }
      case "username": {
        return {
          summary: `Username × ${count}`,
          inputPreview: `wordlist=${params.state.userWordlist}, words=${params.state.userWords}, num=${params.state.userNum}, count=${count}`,
          outputPreview: preview,
        };
      }
      case "ipv4": {
        return {
          summary: `IPv4 ${params.state.ipv4Range} (${params.state.ipv4Mode}) × ${count}`,
          inputPreview: `range=${params.state.ipv4Range}, mode=${params.state.ipv4Mode}, count=${count}`,
          outputPreview: preview,
        };
      }
      case "number": {
        return {
          summary: `Number [${params.state.numMin}..${params.state.numMax}] × ${count}`,
          inputPreview: `min=${params.state.numMin}, max=${params.state.numMax}, float=${params.state.numFloat}, count=${count}`,
          outputPreview: preview,
        };
      }
      case "hostname": {
        return {
          summary: `Hostname × ${count}`,
          inputPreview: `prefix=${params.state.hostPrefix || "-"}, words=${params.state.hostWords}, suffix=${params.state.hostSuffix}, count=${count}`,
          outputPreview: preview,
        };
      }
    }
  }

  function runGenerate(options: { newSeed: boolean; recordMode: "none" | "debounced" | "immediate" }) {
    const tab = getActiveTab();
    const count = Math.max(1, Math.min(100, Math.floor(Number(params.state.count) || 1)));

    let seed = params.state.seed.trim();
    if (options.newSeed || !seed) {
      seed = createCryptoSeed();
      params.state.seed = seed;
    }

    const prng = createPrng(seed);
    let list: string[] = [];

    if (tab === "mac") {
      const macOpts = {
        preset: params.state.macPreset as MacPresetId,
        customPrefix: params.state.macPrefix,
        separator: params.state.macSep as MacSeparator,
        upper: Boolean(params.state.macUpper),
      };
      list = Array.from({ length: count }, () => generateMac(prng, macOpts));
    } else if (tab === "ipv6") {
      const ipv6Opts = {
        mode: (params.state.ipv6Mode === "lla" ? "lla" : "ula") as Ipv6Mode,
        ulaScope: params.state.ipv6UlaScope as Ipv6UlaScope,
        llaIidMode: (params.state.ipv6LlaIid === "eui64" ? "eui64" : "random") as Ipv6LlaIidMode,
        compressed: Boolean(params.state.ipv6Compressed),
        includeCidr: Boolean(params.state.ipv6Cidr),
      };
      list = Array.from({ length: count }, () => generateIpv6(prng, ipv6Opts));
    } else if (tab === "username") {
      const wordlist: WordlistId =
        params.state.userWordlist === "bip39" || params.state.userWordlist === "eff-short"
          ? params.state.userWordlist
          : "eff-large";
      const userOpts = {
        wordlist,
        wordCount: Number(params.state.userWords) || 1,
        capitalize: Boolean(params.state.userCap),
        includeNumber: Boolean(params.state.userNum),
        numberDigits: Number(params.state.userDigits) || 4,
        separator: params.state.userSep as UsernameSeparator,
      };
      list = Array.from({ length: count }, () => generateUsername(prng, userOpts));
    } else if (tab === "ipv4") {
      const ipv4Opts = {
        range: params.state.ipv4Range as Ipv4RangeId,
        mode: params.state.ipv4Mode as Ipv4OutputMode,
      };
      list = Array.from({ length: count }, () => generatePrivateIpv4(prng, ipv4Opts));
    } else if (tab === "number") {
      list = generateNumbers(prng, count, {
        min: Number(params.state.numMin),
        max: Number(params.state.numMax),
        isFloat: Boolean(params.state.numFloat),
        decimals: Number(params.state.numDecimals) || 2,
        unique: Boolean(params.state.numUnique),
        hex: Boolean(params.state.numHex),
      });
    } else {
      const hostOpts = {
        prefix: params.state.hostPrefix,
        wordCount: Number(params.state.hostWords) || 2,
        suffix: params.state.hostSuffix as HostnameSuffix,
        separator: params.state.hostSep as HostnameSeparator,
      };
      list = Array.from({ length: count }, () => generateHostname(prng, hostOpts));
    }

    items = list;

    if (options.recordMode !== "none" && list.length > 0) {
      const meta = buildHistoryMeta(tab, count, list);
      const payload = {
        ...meta,
        params: { ...params.state, seed },
      };
      if (options.recordMode === "immediate") {
        void historyStore.add("random-data", payload);
      } else {
        historyStore.recordDebounced("random-data", payload, 1200);
      }
    }
  }

  function handleRegenerate() {
    skipNextEffect = true;
    runGenerate({ newSeed: true, recordMode: "immediate" });
    params.syncToUrl();
  }

  function selectTab(nextTab: TabId) {
    if (params.state.tab === nextTab) return;
    params.state.tab = nextTab;
    params.state.seed = createCryptoSeed();
  }

  function applyNumberPreset(presetId: NumberPresetId) {
    params.state.numPreset = presetId;
    if (presetId !== "custom") {
      const p = NUMBER_PRESETS[presetId];
      params.state.numMin = p.min;
      params.state.numMax = p.max;
      params.state.numFloat = false;
    }
  }

  function handleManualRangeChange() {
    params.state.numPreset = "custom";
  }

  $effect(() => {
    // Track all reactive parameters
    void params.state.tab;
    void params.state.count;
    void params.state.seed;
    void params.state.macPreset;
    void params.state.macPrefix;
    void params.state.macSep;
    void params.state.macUpper;
    void params.state.ipv6Mode;
    void params.state.ipv6UlaScope;
    void params.state.ipv6LlaIid;
    void params.state.ipv6Compressed;
    void params.state.ipv6Cidr;
    void params.state.userWordlist;
    void params.state.userWords;
    void params.state.userCap;
    void params.state.userNum;
    void params.state.userDigits;
    void params.state.userSep;
    void params.state.ipv4Range;
    void params.state.ipv4Mode;
    void params.state.numPreset;
    void params.state.numMin;
    void params.state.numMax;
    void params.state.numFloat;
    void params.state.numDecimals;
    void params.state.numUnique;
    void params.state.numHex;
    void params.state.hostPrefix;
    void params.state.hostWords;
    void params.state.hostSuffix;
    void params.state.hostSep;

    if (skipNextEffect) {
      skipNextEffect = false;
      return;
    }

    if (!hasInitialized) {
      hasInitialized = true;
      runGenerate({
        newSeed: !restoredInitialSeed,
        recordMode: restoredInitialSeed ? "none" : "debounced",
      });
    } else {
      runGenerate({
        newSeed: false,
        recordMode: "debounced",
      });
    }
    params.syncToUrl();
  });
</script>

<div class="panel">
  <div class="toolbar">
    <div class="segmented tabs-scroll">
      <button type="button" class:active={params.state.tab === "mac"} onclick={() => selectTab("mac")}>
        {t("rand.tabMac")}
      </button>
      <button type="button" class:active={params.state.tab === "ipv6"} onclick={() => selectTab("ipv6")}>
        {t("rand.tabIpv6")}
      </button>
      <button type="button" class:active={params.state.tab === "username"} onclick={() => selectTab("username")}>
        {t("rand.tabUsername")}
      </button>
      <button type="button" class:active={params.state.tab === "ipv4"} onclick={() => selectTab("ipv4")}>
        {t("rand.tabIpv4")}
      </button>
      <button type="button" class:active={params.state.tab === "number"} onclick={() => selectTab("number")}>
        {t("rand.tabNumber")}
      </button>
      <button type="button" class:active={params.state.tab === "hostname"} onclick={() => selectTab("hostname")}>
        {t("rand.tabHostname")}
      </button>
    </div>

    <label class="inline-num">
      <span>{t("gen.count")}</span>
      <input type="number" class="input" style="width:72px" min="1" max="100" bind:value={params.state.count} />
    </label>

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-primary btn-sm" onclick={handleRegenerate}>
      <Icon name="refresh" size={14} />
      <span>{t("gen.generate")}</span>
    </button>
    <CopyButton text={output} label={t("rand.copyAll")} />
  </div>

  <!-- Tab-specific options -->
  {#if params.state.tab === "mac"}
    <div class="options-row">
      <label class="inline-num">
        <span>{t("rand.macPrefixPreset")}</span>
        <select class="select" style="width:auto; min-width:210px" bind:value={params.state.macPreset}>
          {#each MAC_PRESETS as preset (preset.id)}
            <option value={preset.id}>
              {preset.labelKey ? t(preset.labelKey) : preset.label}
            </option>
          {/each}
        </select>
      </label>

      {#if params.state.macPreset === "custom"}
        <label class="inline-num">
          <span>{t("rand.macCustomPrefix")}</span>
          <input
            type="text"
            class="input mono"
            style="width:170px"
            placeholder="52:54:00"
            bind:value={params.state.macPrefix}
          />
        </label>
        {#if macPrefixValidation.error === "invalid"}
          <span class="badge badge-danger">{t("rand.macPrefixInvalid")}</span>
        {:else if macPrefixValidation.error === "tooLong"}
          <span class="badge badge-danger">{t("rand.macPrefixTooLong")}</span>
        {/if}
      {/if}
    </div>

    <div class="options-row">
      <div class="inline-num">
        <span>{t("rand.macFormat")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.macSep === "colon"}
            onclick={() => (params.state.macSep = "colon")}
          >
            aa:bb:cc
          </button>
          <button
            type="button"
            class:active={params.state.macSep === "hyphen"}
            onclick={() => (params.state.macSep = "hyphen")}
          >
            aa-bb-cc
          </button>
          <button
            type="button"
            class:active={params.state.macSep === "dot"}
            onclick={() => (params.state.macSep = "dot")}
          >
            aabb.ccdd
          </button>
          <button
            type="button"
            class:active={params.state.macSep === "none"}
            onclick={() => (params.state.macSep = "none")}
          >
            aabbcc
          </button>
        </div>
      </div>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.macUpper} />
        <span>{t("gen.uppercase")}</span>
      </label>
    </div>
  {:else if params.state.tab === "ipv6"}
    <div class="options-row">
      <div class="inline-num">
        <span>{t("rand.ipv6Type")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.ipv6Mode === "ula"}
            onclick={() => (params.state.ipv6Mode = "ula")}
          >
            {t("rand.ipv6Ula")}
          </button>
          <button
            type="button"
            class:active={params.state.ipv6Mode === "lla"}
            onclick={() => (params.state.ipv6Mode = "lla")}
          >
            {t("rand.ipv6Lla")}
          </button>
        </div>
      </div>

      {#if params.state.ipv6Mode === "ula"}
        <div class="inline-num">
          <span>{t("rand.ipv6Scope")}</span>
          <div class="segmented">
            <button
              type="button"
              class:active={params.state.ipv6UlaScope === "prefix48"}
              onclick={() => (params.state.ipv6UlaScope = "prefix48")}
            >
              /48 {t("rand.ipv6Prefix")}
            </button>
            <button
              type="button"
              class:active={params.state.ipv6UlaScope === "subnet64"}
              onclick={() => (params.state.ipv6UlaScope = "subnet64")}
            >
              /64 {t("rand.ipv6Subnet")}
            </button>
            <button
              type="button"
              class:active={params.state.ipv6UlaScope === "host"}
              onclick={() => (params.state.ipv6UlaScope = "host")}
            >
              {t("rand.ipv6Host")}
            </button>
          </div>
        </div>
      {:else}
        <div class="inline-num">
          <span>{t("rand.ipv6Iid")}</span>
          <div class="segmented">
            <button
              type="button"
              class:active={params.state.ipv6LlaIid === "random"}
              onclick={() => (params.state.ipv6LlaIid = "random")}
            >
              {t("rand.ipv6IidRandom")}
            </button>
            <button
              type="button"
              class:active={params.state.ipv6LlaIid === "eui64"}
              onclick={() => (params.state.ipv6LlaIid = "eui64")}
            >
              EUI-64
            </button>
          </div>
        </div>
      {/if}
    </div>

    <div class="options-row">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.ipv6Compressed} />
        <span>{t("rand.ipv6Compressed")}</span>
      </label>
      {#if params.state.ipv6Mode === "lla" || params.state.ipv6UlaScope === "host"}
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={params.state.ipv6Cidr} />
          <span>{t("rand.ipv6IncludeCidr")}</span>
        </label>
      {/if}
    </div>
  {:else if params.state.tab === "username"}
    <div class="options-row">
      <div class="inline-num">
        <span>{t("gen.wordlist")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.userWordlist === "eff-large"}
            onclick={() => (params.state.userWordlist = "eff-large")}
          >
            {t("gen.wordlistEffLarge")}
          </button>
          <button
            type="button"
            class:active={params.state.userWordlist === "eff-short"}
            onclick={() => (params.state.userWordlist = "eff-short")}
          >
            {t("gen.wordlistEffShort")}
          </button>
          <button
            type="button"
            class:active={params.state.userWordlist === "bip39"}
            onclick={() => (params.state.userWordlist = "bip39")}
          >
            {t("gen.wordlistBip39")}
          </button>
        </div>
      </div>

      <div class="inline-num">
        <span>{t("gen.wordCount")}</span>
        <div class="segmented">
          {#each [1, 2, 3] as n (n)}
            <button
              type="button"
              class:active={Number(params.state.userWords) === n}
              onclick={() => (params.state.userWords = n)}
            >
              {n}
            </button>
          {/each}
        </div>
      </div>
    </div>

    <div class="options-row">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.userCap} />
        <span>{t("rand.userCapitalize")}</span>
      </label>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.userNum} />
        <span>{t("rand.userIncludeNumber")}</span>
      </label>

      {#if params.state.userNum}
        <label class="inline-num">
          <span>{t("rand.userDigits")}</span>
          <input
            type="number"
            class="input"
            style="width:64px"
            min="1"
            max="6"
            bind:value={params.state.userDigits}
          />
        </label>
      {/if}

      <div class="inline-num">
        <span>{t("gen.separator")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.userSep === "none"}
            onclick={() => (params.state.userSep = "none")}
          >
            {t("gen.sepNone")}
          </button>
          <button
            type="button"
            class:active={params.state.userSep === "hyphen"}
            onclick={() => (params.state.userSep = "hyphen")}
          >
            -
          </button>
          <button
            type="button"
            class:active={params.state.userSep === "underscore"}
            onclick={() => (params.state.userSep = "underscore")}
          >
            _
          </button>
          <button
            type="button"
            class:active={params.state.userSep === "dot"}
            onclick={() => (params.state.userSep = "dot")}
          >
            .
          </button>
        </div>
      </div>
    </div>
  {:else if params.state.tab === "ipv4"}
    <div class="options-row">
      <label class="inline-num">
        <span>{t("rand.ipv4Range")}</span>
        <select class="select" style="width:auto; min-width:220px" bind:value={params.state.ipv4Range}>
          <option value="rfc1918-10">RFC 1918 (10.0.0.0/8)</option>
          <option value="rfc1918-172">RFC 1918 (172.16.0.0/12)</option>
          <option value="rfc1918-192">RFC 1918 (192.168.0.0/16)</option>
          <option value="cgnat">CGNAT / RFC 6598 (100.64.0.0/10)</option>
          <option value="link-local">Link-Local / RFC 3927 (169.254.0.0/16)</option>
          <option value="testnet">TEST-NET / RFC 5737</option>
        </select>
      </label>

      <div class="inline-num">
        <span>{t("rand.ipv4OutputMode")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.ipv4Mode === "host"}
            onclick={() => (params.state.ipv4Mode = "host")}
          >
            {t("rand.ipv4Host")}
          </button>
          <button
            type="button"
            class:active={params.state.ipv4Mode === "subnet24"}
            onclick={() => (params.state.ipv4Mode = "subnet24")}
          >
            /24 {t("rand.ipv6Subnet")}
          </button>
          <button
            type="button"
            class:active={params.state.ipv4Mode === "subnet16"}
            onclick={() => (params.state.ipv4Mode = "subnet16")}
          >
            /16 {t("rand.ipv6Subnet")}
          </button>
        </div>
      </div>
    </div>
  {:else if params.state.tab === "number"}
    <div class="options-row">
      <label class="inline-num">
        <span>{t("rand.numPreset")}</span>
        <select
          class="select"
          style="width:auto; min-width:200px"
          value={params.state.numPreset}
          onchange={(e) => applyNumberPreset((e.currentTarget as HTMLSelectElement).value as NumberPresetId)}
        >
          <option value="port-dynamic">{t("rand.numPresetDynamicPort")} (49152–65535)</option>
          <option value="port-registered">{t("rand.numPresetRegisteredPort")} (1024–49151)</option>
          <option value="port-non-priv">{t("rand.numPresetNonPrivPort")} (1024–65535)</option>
          <option value="percent">{t("rand.numPresetPercent")} (0–100)</option>
          <option value="dice-d6">D6 (1–6)</option>
          <option value="dice-d20">D20 (1–20)</option>
          <option value="custom">{t("gen.custom")}</option>
        </select>
      </label>

      <label class="inline-num">
        <span>{t("rand.numMin")}</span>
        <input
          type="number"
          class="input"
          style="width:100px"
          bind:value={params.state.numMin}
          oninput={handleManualRangeChange}
        />
      </label>

      <label class="inline-num">
        <span>{t("rand.numMax")}</span>
        <input
          type="number"
          class="input"
          style="width:100px"
          bind:value={params.state.numMax}
          oninput={handleManualRangeChange}
        />
      </label>
    </div>

    <div class="options-row">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.numFloat} />
        <span>{t("rand.numFloat")}</span>
      </label>

      {#if params.state.numFloat}
        <label class="inline-num">
          <span>{t("rand.numDecimals")}</span>
          <input
            type="number"
            class="input"
            style="width:64px"
            min="1"
            max="8"
            bind:value={params.state.numDecimals}
          />
        </label>
      {:else}
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={params.state.numUnique} />
          <span>{t("rand.numUnique")}</span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={params.state.numHex} />
          <span>{t("rand.numHex")}</span>
        </label>
      {/if}
    </div>
  {:else}
    <div class="options-row">
      <label class="inline-num">
        <span>{t("rand.hostPrefix")}</span>
        <input
          type="text"
          class="input mono"
          style="width:140px"
          placeholder="vm / node"
          bind:value={params.state.hostPrefix}
        />
      </label>

      <div class="inline-num">
        <span>{t("gen.wordCount")}</span>
        <div class="segmented">
          {#each [1, 2, 3] as n (n)}
            <button
              type="button"
              class:active={Number(params.state.hostWords) === n}
              onclick={() => (params.state.hostWords = n)}
            >
              {n}
            </button>
          {/each}
        </div>
      </div>

      <div class="inline-num">
        <span>{t("rand.hostSuffix")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.hostSuffix === "none"}
            onclick={() => (params.state.hostSuffix = "none")}
          >
            {t("gen.sepNone")}
          </button>
          <button
            type="button"
            class:active={params.state.hostSuffix === "hex4"}
            onclick={() => (params.state.hostSuffix = "hex4")}
          >
            Hex4
          </button>
          <button
            type="button"
            class:active={params.state.hostSuffix === "digits4"}
            onclick={() => (params.state.hostSuffix = "digits4")}
          >
            0000
          </button>
        </div>
      </div>

      <div class="inline-num">
        <span>{t("gen.separator")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.hostSep === "hyphen"}
            onclick={() => (params.state.hostSep = "hyphen")}
          >
            -
          </button>
          <button
            type="button"
            class:active={params.state.hostSep === "underscore"}
            onclick={() => (params.state.hostSep = "underscore")}
          >
            _
          </button>
          <button
            type="button"
            class:active={params.state.hostSep === "dot"}
            onclick={() => (params.state.hostSep = "dot")}
          >
            .
          </button>
        </div>
      </div>
    </div>
  {/if}

  <!-- Output header -->
  <div class="output-header">
    <div class="output-meta">
      <span class="badge">{items.length} {t("rand.items")}</span>
      <span class="seed-badge mono" title={t("rand.seedHint")}>
        {t("rand.seed")}: {params.state.seed}
      </span>
    </div>
    <div class="segmented">
      <button type="button" class:active={viewMode === "list"} onclick={() => (viewMode = "list")}>
        {t("rand.viewList")}
      </button>
      <button type="button" class:active={viewMode === "text"} onclick={() => (viewMode = "text")}>
        {t("rand.viewText")}
      </button>
    </div>
  </div>

  {#if viewMode === "list"}
    <div class="result-list">
      {#each items as item, idx (idx)}
        <div class="result-row">
          <span class="result-index mono">{idx + 1}</span>
          <code class="result-value mono">{item}</code>
          <CopyButton text={item} variant="ghost" size="sm" />
        </div>
      {/each}
    </div>
  {:else}
    <textarea class="textarea mono" rows="10" readonly value={output}></textarea>
  {/if}

  <p class="footer-note">{t("rand.nonCryptoNote")}</p>
</div>

<style>
  .tabs-scroll {
    max-width: 100%;
    overflow-x: auto;
  }

  .inline-num {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .options-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    margin-bottom: 12px;
  }

  .output-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    margin-bottom: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .output-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .seed-badge {
    font-size: 11px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 2px 8px;
  }

  .result-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 440px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .result-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px 6px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    transition: border-color 0.12s;
  }

  .result-row:hover {
    border-color: var(--border-strong);
  }

  .result-index {
    font-size: 11px;
    color: var(--text-muted);
    min-width: 22px;
    text-align: right;
    user-select: none;
  }

  .result-value {
    flex: 1;
    min-width: 0;
    word-break: break-all;
    color: var(--text);
    font-size: 13.5px;
    user-select: all;
  }

  .footer-note {
    margin: 12px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }
</style>

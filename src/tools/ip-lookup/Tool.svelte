<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { formatBigInt, formatCountCompact, type BadgeTone } from "../ip-cidr/cidr";
  import {
    DB_SPECS,
    deleteCachedDatabase,
    downloadAndCacheDatabase,
    inspectCachedDatabases,
    isCacheStorageSupported,
    lookupIpInDbs,
    type DbKind,
    type DbMetaInfo,
    type DownloadProgress,
    type IpDbLookupResult,
  } from "./mmdb-store";
  import {
    CUSTOM_API_PRESET_ID,
    PUBLIC_IP_API_PRESETS,
    fetchMyPublicIp,
    isValidHttpUrl,
    loadMyIpConfig,
    resolveMyIpApiUrl,
    saveMyIpConfig,
    type MyIpApiConfig,
  } from "./ip-api";
  import {
    countryCodeToFlag,
    formatCanonicalPrefix,
    getContinentLabel,
    getLocalizedCountryName,
    parseLookupTarget,
    type ParsedLookupTarget,
  } from "./ip-helper";

  const SAMPLES = [
    "8.8.8.8",
    "1.1.1.0/24",
    "223.5.5.5",
    "2001:4860:4860::8888",
    "2606:4700:4700::/48",
    "192.168.1.1",
  ] as const;

  const params = createToolParams({
    q: "",
    country: true as boolean,
    asn: false as boolean,
  });

  let locale = $derived(i18n.locale);

  // Database cache state
  let cacheSupported = $state(isCacheStorageSupported());
  let dbMeta = $state<Partial<Record<DbKind, DbMetaInfo>>>({});
  let downloading = $state<Partial<Record<DbKind, DownloadProgress>>>({});
  let dbError = $state<Partial<Record<DbKind, string>>>({});
  const downloadControllers = new Map<DbKind, AbortController>();

  // My Public IP API config state
  let myIpConfig = $state<MyIpApiConfig>(loadMyIpConfig());
  let showMyIpConfig = $state(false);
  let myIpLoading = $state(false);
  let myIpError = $state<string | null>(null);
  let myIpController: AbortController | null = null;

  // Lookup state
  let lookingUp = $state(false);
  let lookupError = $state<string | null>(null);
  let activeTarget = $state<ParsedLookupTarget | null>(null);
  let lookupResult = $state<IpDbLookupResult | null>(null);

  let parsedInput = $derived(params.state.q.trim() ? parseLookupTarget(params.state.q) : null);
  let resolvedApiUrl = $derived(resolveMyIpApiUrl(myIpConfig));
  let isApiUrlValid = $derived(isValidHttpUrl(resolvedApiUrl));

  onMount(async () => {
    dbMeta = await inspectCachedDatabases();
    if (dbMeta.asn && typeof window !== "undefined" && !new URLSearchParams(window.location.search).has("asn")) {
      params.state.asn = true;
    }
    // If URL / history restored a query and at least one enabled DB is already cached, auto-query
    if (params.state.q.trim()) {
      const hasCachedEnabled =
        (params.state.country && Boolean(dbMeta.country)) || (params.state.asn && Boolean(dbMeta.asn));
      if (hasCachedEnabled) {
        void runLookup({ autoDownloadMissing: false });
      }
    }
  });

  onDestroy(() => {
    for (const ctrl of downloadControllers.values()) {
      ctrl.abort();
    }
    downloadControllers.clear();
    myIpController?.abort();
  });

  function updateMyIpConfig(patch: Partial<MyIpApiConfig>) {
    myIpConfig = { ...myIpConfig, ...patch };
    saveMyIpConfig(myIpConfig);
    myIpError = null;
  }

  function badgeClass(tone: BadgeTone): string {
    switch (tone) {
      case "primary":
        return "badge badge-primary";
      case "success":
        return "badge badge-success";
      case "warning":
        return "badge badge-warning";
      case "danger":
        return "badge badge-danger";
      default:
        return "badge";
    }
  }

  function formatDateTime(ms?: number): string {
    if (!ms) return "—";
    try {
      return new Intl.DateTimeFormat(locale === "zh-CN" ? "zh-CN" : "en-US", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ms));
    } catch {
      return new Date(ms).toLocaleString();
    }
  }

  async function downloadDb(kind: DbKind): Promise<boolean> {
    if (downloadControllers.has(kind)) return false;
    const ctrl = new AbortController();
    downloadControllers.set(kind, ctrl);
    dbError = { ...dbError, [kind]: undefined };
    downloading = {
      ...downloading,
      [kind]: {
        loadedBytes: 0,
        totalBytes: DB_SPECS[kind].estimatedBytes,
        percent: 0,
      },
    };

    try {
      const info = await downloadAndCacheDatabase(kind, {
        signal: ctrl.signal,
        onProgress: (p) => {
          downloading = { ...downloading, [kind]: p };
        },
      });
      dbMeta = { ...dbMeta, [kind]: info };
      if (kind === "asn") {
        params.state.asn = true;
        params.syncToUrl();
      } else if (kind === "country") {
        params.state.country = true;
        params.syncToUrl();
      }
      if (activeTarget) {
        lookupResult = await lookupIpInDbs(activeTarget.queryIp, {
          useCountry: params.state.country,
          useAsn: params.state.asn,
        });
      }
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return false;
      }
      dbError = {
        ...dbError,
        [kind]: err instanceof Error ? err.message : String(err),
      };
      return false;
    } finally {
      downloadControllers.delete(kind);
      const nextDownloading = { ...downloading };
      delete nextDownloading[kind];
      downloading = nextDownloading;
    }
  }

  function cancelDownload(kind: DbKind) {
    downloadControllers.get(kind)?.abort();
  }

  async function removeDb(kind: DbKind) {
    await deleteCachedDatabase(kind);
    const nextMeta = { ...dbMeta };
    delete nextMeta[kind];
    dbMeta = nextMeta;
    dbError = { ...dbError, [kind]: undefined };
    if (kind === "asn") {
      params.state.asn = false;
      params.syncToUrl();
    }
  }

  async function runLookup(options?: { autoDownloadMissing?: boolean }) {
    const autoDownload = options?.autoDownloadMissing ?? true;
    lookupError = null;
    params.syncToUrl();

    const parsed = parseLookupTarget(params.state.q);
    if (!parsed.ok) {
      lookupError = t(parsed.errorKey, parsed.errorParams);
      return;
    }

    if (!params.state.country && !params.state.asn) {
      lookupError = t("iplookup.err.noDbSelected");
      return;
    }

    lookingUp = true;
    try {
      const neededKinds: DbKind[] = [];
      if (params.state.country && !dbMeta.country) neededKinds.push("country");
      if (params.state.asn && !dbMeta.asn) neededKinds.push("asn");

      if (neededKinds.length > 0) {
        if (!autoDownload) {
          return;
        }
        for (const kind of neededKinds) {
          const ok = await downloadDb(kind);
          if (!ok && !dbMeta[kind]) {
            lookupError = dbError[kind] || t("iplookup.err.downloadFailed");
            return;
          }
        }
      }

      const res = await lookupIpInDbs(parsed.data.queryIp, {
        useCountry: params.state.country,
        useAsn: params.state.asn,
      });

      activeTarget = parsed.data;
      lookupResult = res;

      // Record to tool history
      const summaryParts: string[] = [parsed.data.isPrefix ? parsed.data.parsed.canonicalCidr : parsed.data.queryIp];
      if (res.country?.data?.country_code) {
        const flag = countryCodeToFlag(res.country.data.country_code);
        const cname = getLocalizedCountryName(res.country.data.country_code, res.country.data.country_name, locale);
        summaryParts.push(`${flag} ${cname}`.trim());
      }
      if (res.asn?.data?.asn) {
        const org = res.asn.data.org || res.asn.data.name || "";
        summaryParts.push(`AS${res.asn.data.asn}${org ? ` (${org})` : ""}`);
      }

      historyStore.add("ip-lookup", {
        summary: summaryParts.join(" · "),
        inputPreview: parsed.data.rawInput,
        outputPreview: summaryParts.slice(1).join(" | ") || t("iplookup.noRecordShort"),
        params: { ...params.state },
      });
    } catch (err) {
      lookupError = err instanceof Error ? err.message : String(err);
    } finally {
      lookingUp = false;
    }
  }

  function applySample(sample: string) {
    params.state.q = sample;
    void runLookup();
  }

  async function handleQueryMyIp() {
    myIpError = null;
    if (!myIpConfig.enabled || !isApiUrlValid) {
      showMyIpConfig = true;
      myIpError = !myIpConfig.enabled ? t("iplookup.myIp.enableFirst") : t("iplookup.myIp.invalidUrl");
      return;
    }

    myIpController?.abort();
    const ctrl = new AbortController();
    myIpController = ctrl;
    myIpLoading = true;

    try {
      const ip = await fetchMyPublicIp(resolvedApiUrl, ctrl.signal);
      if (ctrl.signal.aborted) return;
      params.state.q = ip;
      await runLookup();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      myIpError = err instanceof Error ? err.message : String(err);
    } finally {
      if (myIpController === ctrl) {
        myIpController = null;
      }
      myIpLoading = false;
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      void runLookup();
    }
  }

  let jsonPreview = $derived.by(() => {
    if (!activeTarget || !lookupResult) return "";
    return JSON.stringify(
      {
        query: activeTarget.rawInput,
        queryIp: activeTarget.queryIp,
        isPrefix: activeTarget.isPrefix,
        canonicalCidr: activeTarget.isPrefix ? activeTarget.parsed.canonicalCidr : undefined,
        ipVersion: `IPv${activeTarget.parsed.version}`,
        country: lookupResult.country
          ? {
              ...lookupResult.country.data,
              matchedPrefix: formatCanonicalPrefix(activeTarget.queryIp, lookupResult.country.prefixLength),
            }
          : undefined,
        asn: lookupResult.asn
          ? {
              ...lookupResult.asn.data,
              matchedPrefix: formatCanonicalPrefix(activeTarget.queryIp, lookupResult.asn.prefixLength),
            }
          : undefined,
      },
      null,
      2,
    );
  });
</script>

<!-- Query Panel -->
<div class="panel">
  <div class="toolbar">
    <span class="field-label">{t("iplookup.quickSamples")}</span>
    {#each SAMPLES as sample}
      <button type="button" class="btn btn-sm" onclick={() => applySample(sample)}>
        {sample}
      </button>
    {/each}
    <div class="toolbar-spacer"></div>
    <button
      type="button"
      class="btn btn-sm"
      class:btn-primary={showMyIpConfig}
      onclick={() => (showMyIpConfig = !showMyIpConfig)}
    >
      <Icon name="globe" size={14} />
      {t("iplookup.myIp.settingsBtn")}
    </button>
  </div>

  <div class="query-row">
    <div class="query-input-wrap">
      <input
        type="search"
        class="input mono"
        bind:value={params.state.q}
        onkeydown={handleKeydown}
        placeholder={t("iplookup.inputPlaceholder")}
        aria-label={t("iplookup.inputLabel")}
      />
    </div>
    <button type="button" class="btn btn-primary" disabled={lookingUp} onclick={() => void runLookup()}>
      <Icon name="search" size={15} />
      {lookingUp ? t("iplookup.querying") : t("iplookup.queryBtn")}
    </button>
    <button
      type="button"
      class="btn"
      disabled={myIpLoading || lookingUp}
      onclick={() => void handleQueryMyIp()}
      title={t("iplookup.myIp.btnTitle")}
    >
      <Icon name="globe" size={15} />
      {myIpLoading ? t("iplookup.myIp.fetching") : t("iplookup.myIp.btn")}
    </button>
  </div>

  {#if params.state.q.trim() && parsedInput && !parsedInput.ok}
    <div class="inline-error">
      {t(parsedInput.errorKey, parsedInput.errorParams)}
    </div>
  {/if}
  {#if lookupError}
    <div class="inline-error">{lookupError}</div>
  {/if}
  {#if myIpError}
    <div class="inline-error">{myIpError}</div>
  {/if}

  <!-- My Public IP API Configuration -->
  {#if showMyIpConfig}
    <div class="myip-config-box">
      <div class="myip-config-header">
        <strong>{t("iplookup.myIp.configTitle")}</strong>
        <label class="toggle-label">
          <input
            type="checkbox"
            checked={myIpConfig.enabled}
            onchange={(e) => updateMyIpConfig({ enabled: e.currentTarget.checked })}
          />
          <span>{t("iplookup.myIp.enableLabel")}</span>
        </label>
      </div>

      <div class="privacy-notice">
        <Icon name="shield" size={15} />
        <span>{t("iplookup.myIp.privacyNotice")}</span>
      </div>

      <div class="myip-form-grid">
        <div class="form-field">
          <label class="field-label" for="myip-preset-select">{t("iplookup.myIp.presetLabel")}</label>
          <select
            id="myip-preset-select"
            class="select"
            value={myIpConfig.presetId}
            onchange={(e) => updateMyIpConfig({ presetId: e.currentTarget.value })}
          >
            {#each PUBLIC_IP_API_PRESETS as preset}
              <option value={preset.id}>{preset.label}</option>
            {/each}
            <option value={CUSTOM_API_PRESET_ID}>{t("iplookup.myIp.customOption")}</option>
          </select>
        </div>

        {#if myIpConfig.presetId === CUSTOM_API_PRESET_ID}
          <div class="form-field">
            <label class="field-label" for="myip-custom-url">{t("iplookup.myIp.customUrlLabel")}</label>
            <input
              id="myip-custom-url"
              type="url"
              class="input mono"
              value={myIpConfig.customUrl}
              oninput={(e) => updateMyIpConfig({ customUrl: e.currentTarget.value })}
              placeholder="https://ipinfo.io/ip"
            />
          </div>
        {:else}
          <div class="form-field">
            <span class="field-label">{t("iplookup.myIp.activeEndpoint")}</span>
            <div class="endpoint-preview mono">{resolvedApiUrl}</div>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<!-- Lookup Results -->
{#if activeTarget && lookupResult}
  <div class="results-section">
    <!-- Target Overview -->
    <div class="panel">
      <div class="section-header">
        <div class="section-title-group">
          <Icon name="network" size={16} />
          <span class="section-title">
            {activeTarget.isPrefix ? activeTarget.parsed.canonicalCidr : activeTarget.queryIp}
          </span>
          <span class="badge badge-primary">IPv{activeTarget.parsed.version}</span>
          <span class={badgeClass(activeTarget.classification.scopeTone)}>
            {t(activeTarget.classification.scopeKey)}
          </span>
          <span class={badgeClass(activeTarget.classification.addressTypeTone)}>
            {t(activeTarget.classification.addressTypeKey)}
          </span>
        </div>
        <div class="section-actions">
          <CopyButton
            text={activeTarget.isPrefix ? activeTarget.parsed.canonicalCidr : activeTarget.queryIp}
            label={t("iplookup.copyTarget")}
          />
          {#if jsonPreview}
            <CopyButton text={jsonPreview} label="JSON" />
          {/if}
        </div>
      </div>

      <div class="meta-strip">
        <div class="meta-item">
          <span class="meta-k">{t("iplookup.queryAddress")}</span>
          <span class="meta-v mono">{activeTarget.queryIp}</span>
        </div>
        {#if activeTarget.isPrefix}
          <div class="meta-item">
            <span class="meta-k">{t("iplookup.cidrRange")}</span>
            <span class="meta-v mono">
              {activeTarget.parsed.networkStr} – {activeTarget.parsed.broadcastStr}
            </span>
          </div>
          <div class="meta-item">
            <span class="meta-k">{t("iplookup.totalAddresses")}</span>
            <span class="meta-v mono">
              {formatCountCompact(activeTarget.parsed.totalAddresses, activeTarget.parsed.hostBits)}
              ({formatBigInt(activeTarget.parsed.totalAddresses)})
            </span>
          </div>
        {/if}
      </div>
    </div>

    <!-- Country & ASN Result Cards -->
    <div class="results-grid">
      {#if params.state.country}
        <div class="panel result-card">
          <div class="card-head">
            <span class="card-title">{t("iplookup.countryCardTitle")}</span>
            {#if lookupResult.country?.prefixLength}
              <span class="badge mono">
                {formatCanonicalPrefix(activeTarget.queryIp, lookupResult.country.prefixLength)}
              </span>
            {/if}
          </div>

          {#if lookupResult.country?.data && (lookupResult.country.data.country_code || lookupResult.country.data.country_name)}
            {@const c = lookupResult.country.data}
            {@const flag = countryCodeToFlag(c.country_code)}
            {@const localizedName = getLocalizedCountryName(c.country_code, c.country_name, locale)}
            <div class="country-hero">
              {#if flag}
                <span class="country-flag" aria-hidden="true">{flag}</span>
              {/if}
              <div>
                <div class="country-main-name">{localizedName}</div>
                {#if c.country_name && c.country_name !== localizedName}
                  <div class="country-sub-name">{c.country_name}</div>
                {/if}
              </div>
            </div>
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.countryCode")}</span>
                <span class="kv-v mono">{c.country_code || "—"}</span>
              </div>
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.continent")}</span>
                <span class="kv-v">{getContinentLabel(c.continent_code, locale)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.matchedPrefix")}</span>
                <span class="kv-v mono">
                  {formatCanonicalPrefix(activeTarget.queryIp, lookupResult.country.prefixLength)}
                </span>
              </div>
            </div>
          {:else}
            <div class="empty-record">{t("iplookup.noCountryRecord")}</div>
          {/if}
        </div>
      {/if}

      {#if params.state.asn}
        <div class="panel result-card">
          <div class="card-head">
            <span class="card-title">{t("iplookup.asnCardTitle")}</span>
            {#if lookupResult.asn?.prefixLength}
              <span class="badge mono">
                {formatCanonicalPrefix(activeTarget.queryIp, lookupResult.asn.prefixLength)}
              </span>
            {/if}
          </div>

          {#if lookupResult.asn?.data && (lookupResult.asn.data.asn || lookupResult.asn.data.org || lookupResult.asn.data.name)}
            {@const a = lookupResult.asn.data}
            <div class="asn-hero">
              {#if a.asn}
                <span class="badge badge-primary mono asn-badge">AS{a.asn}</span>
              {/if}
              <span class="asn-org">{a.org || a.name || "—"}</span>
            </div>
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.asnNumber")}</span>
                <span class="kv-v mono">{a.asn ? `AS${a.asn}` : "—"}</span>
              </div>
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.asnName")}</span>
                <span class="kv-v mono">{a.name || "—"}</span>
              </div>
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.asnOrg")}</span>
                <span class="kv-v">{a.org || "—"}</span>
              </div>
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.asnDomain")}</span>
                <span class="kv-v mono">
                  {#if a.domain}
                    <a
                      href={`https://${a.domain.replace(/^https?:\/\//, "")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="domain-link"
                    >
                      {a.domain}
                    </a>
                  {:else}
                    —
                  {/if}
                </span>
              </div>
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.asnCountry")}</span>
                <span class="kv-v">
                  {#if a.country_code}
                    {countryCodeToFlag(a.country_code)} {a.country_code}
                  {:else}
                    —
                  {/if}
                </span>
              </div>
              <div class="kv-row">
                <span class="kv-k">{t("iplookup.matchedPrefix")}</span>
                <span class="kv-v mono">
                  {formatCanonicalPrefix(activeTarget.queryIp, lookupResult.asn.prefixLength)}
                </span>
              </div>
            </div>
          {:else}
            <div class="empty-record">{t("iplookup.noAsnRecord")}</div>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<!-- Database Cache & Status Panel -->
<div class="panel db-panel">
  <div class="db-panel-head">
    <div>
      <div class="db-panel-title">
        <Icon name="database" size={16} />
        <span>{t("iplookup.db.title")}</span>
      </div>
      <div class="db-panel-subtitle">
        {t("iplookup.db.subtitle")}
        <a
          href="https://github.com/iplocate/ip-address-databases"
          target="_blank"
          rel="noopener noreferrer"
          class="source-link"
        >
          iplocate/ip-address-databases
        </a>
      </div>
    </div>
  </div>

  {#if !cacheSupported}
    <div class="inline-error">{t("iplookup.db.cacheUnsupported")}</div>
  {/if}

  <div class="split-grid">
    {#each ["country", "asn"] as const as kind}
      {@const spec = DB_SPECS[kind]}
      {@const meta = dbMeta[kind]}
      {@const prog = downloading[kind]}
      {@const err = dbError[kind]}
      <div class="db-card">
        <div class="db-card-top">
          <label class="toggle-label">
            <input
              type="checkbox"
              checked={kind === "country" ? params.state.country : params.state.asn}
              onchange={(e) => {
                if (kind === "country") {
                  params.state.country = e.currentTarget.checked;
                } else {
                  params.state.asn = e.currentTarget.checked;
                }
                params.syncToUrl();
              }}
            />
            <span class="db-name">
              {kind === "country" ? t("iplookup.db.countryTitle") : t("iplookup.db.asnTitle")}
            </span>
            {#if kind === "asn"}
              <span class="db-optional">{t("iplookup.db.optional")}</span>
            {/if}
          </label>
          {#if meta}
            <span class="badge badge-success">{t("iplookup.db.cached")}</span>
          {:else}
            <span class="badge">{t("iplookup.db.notCached")}</span>
          {/if}
        </div>

        <div class="db-file-row mono">
          <span>{spec.fileName}</span>
          <span>~{formatByteSize(meta?.sizeBytes ?? spec.estimatedBytes)}</span>
        </div>

        {#if meta}
          <div class="db-meta-lines">
            {#if meta.buildEpoch}
              <div>{t("iplookup.db.buildDate")}: {formatDateTime(meta.buildEpoch)}</div>
            {/if}
            <div>{t("iplookup.db.cachedAt")}: {formatDateTime(meta.cachedAt)}</div>
          </div>
        {/if}

        {#if prog}
          <div class="progress-wrap">
            <div class="progress-bar">
              <div class="progress-fill" style="width: {prog.percent}%"></div>
            </div>
            <div class="progress-text">
              <span>{formatByteSize(prog.loadedBytes)} / {formatByteSize(prog.totalBytes)}</span>
              <span>{prog.percent}%</span>
            </div>
          </div>
        {/if}

        {#if err}
          <div class="inline-error">{err}</div>
        {/if}

        <div class="db-actions">
          {#if prog}
            <button type="button" class="btn btn-sm" onclick={() => cancelDownload(kind)}>
              {t("iplookup.db.cancel")}
            </button>
          {:else if meta}
            <button type="button" class="btn btn-sm" onclick={() => void downloadDb(kind)}>
              <Icon name="refresh" size={13} />
              {t("iplookup.db.update")}
            </button>
            <button type="button" class="btn btn-sm btn-danger-outline" onclick={() => void removeDb(kind)}>
              {t("iplookup.db.clear")}
            </button>
          {:else}
            <button type="button" class="btn btn-sm btn-primary" onclick={() => void downloadDb(kind)}>
              {t("iplookup.db.download")}
            </button>
          {/if}
        </div>
      </div>
    {/each}
  </div>
</div>

<style>
  .query-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .query-input-wrap {
    flex: 1;
    min-width: 240px;
  }

  .inline-error {
    margin-top: 10px;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
  }

  .myip-config-box {
    margin-top: 14px;
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .myip-config-header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }

  .toggle-label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    cursor: pointer;
    font-size: 13px;
  }

  .privacy-notice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 12.5px;
    line-height: 1.45;
  }

  .myip-form-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .form-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .endpoint-preview {
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 12.5px;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .results-section {
    margin-top: 14px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .results-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 14px;
  }

  .section-header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }

  .section-title-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .section-title {
    font-family: var(--font-mono);
    font-size: 16px;
    font-weight: 700;
  }

  .section-actions {
    display: flex;
    gap: 8px;
  }

  .meta-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .meta-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .meta-k {
    font-size: 12px;
    color: var(--text-muted);
  }

  .meta-v {
    font-size: 13px;
    font-weight: 500;
  }

  .result-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .card-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  .card-title {
    font-weight: 600;
    font-size: 14px;
  }

  .country-hero {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .country-flag {
    font-size: 32px;
    line-height: 1;
  }

  .country-main-name {
    font-size: 17px;
    font-weight: 700;
  }

  .country-sub-name {
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .asn-hero {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .asn-badge {
    font-size: 13px;
    padding: 3px 8px;
  }

  .asn-org {
    font-size: 15px;
    font-weight: 600;
  }

  .kv-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .kv-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    font-size: 13px;
  }

  .kv-k {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .kv-v {
    text-align: right;
    word-break: break-word;
  }

  .domain-link,
  .source-link {
    color: var(--primary);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .empty-record {
    color: var(--text-muted);
    font-size: 13px;
    padding: 8px 0;
  }

  .db-panel {
    margin-top: 14px;
  }

  .db-panel-head {
    margin-bottom: 12px;
  }

  .db-panel-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 14px;
  }

  .db-panel-subtitle {
    margin-top: 4px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .db-card {
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .db-card-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  .db-name {
    font-weight: 600;
  }

  .db-optional {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .db-file-row {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .db-meta-lines {
    font-size: 12px;
    color: var(--text-muted);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .progress-bar {
    height: 6px;
    border-radius: 999px;
    background: var(--border);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.15s ease;
  }

  .progress-text {
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .db-actions {
    display: flex;
    gap: 8px;
    margin-top: 2px;
  }

  .btn-danger-outline {
    color: var(--danger);
    border-color: var(--danger);
  }

  .mono {
    font-family: var(--font-mono);
  }

  @media (max-width: 760px) {
    .myip-form-grid {
      grid-template-columns: 1fr;
    }
  }
</style>

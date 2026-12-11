<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    classifyCidr,
    compareCidrs,
    extendCidr,
    formatBigInt,
    formatCountCompact,
    parseCidr,
    splitCidr,
    toBinaryGroups,
    toBinaryString,
    type BadgeTone,
    type BinaryGroup,
  } from "./cidr";

  const params = createToolParams({
    cidr: "192.168.0.0/16",
    ref: "",
    split: 4,
    extend: 2,
  });

  const SAMPLES = [
    { label: "192.168.0.0/16", cidr: "192.168.0.0/16", ref: "192.168.10.0/24" },
    { label: "10.24.5.12/22", cidr: "10.24.5.12/22", ref: "" },
    { label: "224.0.0.0/24", cidr: "224.0.0.0/24", ref: "" },
    { label: "2001:db8::/32", cidr: "2001:db8::/32", ref: "2001:db8:abcd::/48" },
    { label: "fe80::1/64", cidr: "fe80::1/64", ref: "" },
  ];

  let mainResult = $derived(parseCidr(params.state.cidr));
  let mainCidr = $derived(mainResult.ok ? mainResult.data : null);

  let hasRefInput = $derived(params.state.ref.trim().length > 0);
  let refResult = $derived(hasRefInput ? parseCidr(params.state.ref) : null);
  let refCidr = $derived(refResult && refResult.ok ? refResult.data : null);

  let classification = $derived(mainCidr ? classifyCidr(mainCidr) : null);
  let overlap = $derived(mainCidr && refCidr ? compareCidrs(mainCidr, refCidr) : null);

  let splitParts = $derived<2 | 4 | 8>(params.state.split === 2 ? 2 : params.state.split === 8 ? 8 : 4);
  let splitResult = $derived(mainCidr ? splitCidr(mainCidr, splitParts) : null);

  let extendFactor = $derived<2 | 4 | 8>(params.state.extend === 4 ? 4 : params.state.extend === 8 ? 8 : 2);
  let extendResult = $derived(mainCidr ? extendCidr(mainCidr, extendFactor) : null);

  let binaryRows = $derived.by(() => {
    if (!mainCidr) return [];
    const rows: {
      id: string;
      label: string;
      groups: BinaryGroup[];
      plain: string;
      isMask?: boolean;
    }[] = [];

    if (mainCidr.hasHostBits) {
      rows.push({
        id: "input",
        label: t("ip.inputAddress"),
        groups: toBinaryGroups(mainCidr.inputIp, mainCidr.version),
        plain: toBinaryString(mainCidr.inputIp, mainCidr.version),
      });
    }

    rows.push({
      id: "network",
      label: t("ip.networkAddress"),
      groups: toBinaryGroups(mainCidr.network, mainCidr.version),
      plain: toBinaryString(mainCidr.network, mainCidr.version),
    });

    rows.push({
      id: "mask",
      label: t("ip.subnetMask"),
      groups: toBinaryGroups(mainCidr.mask, mainCidr.version),
      plain: toBinaryString(mainCidr.mask, mainCidr.version),
      isMask: true,
    });

    rows.push({
      id: "broadcast",
      label: mainCidr.version === 4 ? t("ip.broadcastAddress") : t("ip.lastAddress"),
      groups: toBinaryGroups(mainCidr.broadcast, mainCidr.version),
      plain: toBinaryString(mainCidr.broadcast, mainCidr.version),
    });

    return rows;
  });

  $effect(() => {
    params.syncToUrl();
    if (mainCidr) {
      historyStore.recordDebounced("ip-cidr", {
        summary: `IPv${mainCidr.version} ${mainCidr.canonicalCidr}`,
        inputPreview: params.state.ref.trim()
          ? `${params.state.cidr.trim()} vs ${params.state.ref.trim()}`
          : params.state.cidr.trim(),
        outputPreview: `${mainCidr.networkStr} - ${mainCidr.broadcastStr} (${formatCountCompact(mainCidr.totalAddresses, mainCidr.hostBits)} IPs)`,
        params: { ...params.state },
      });
    }
  });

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

  function applySample(sample: (typeof SAMPLES)[number]) {
    params.state.cidr = sample.cidr;
    params.state.ref = sample.ref;
  }

  function swapInputs() {
    const tmp = params.state.cidr;
    params.state.cidr = params.state.ref;
    params.state.ref = tmp;
  }

  function loadSubnet(cidr: string) {
    params.state.cidr = cidr;
  }

  function allSplitCidrsText(): string {
    if (!splitResult || !splitResult.ok) return "";
    return splitResult.subnets.map((s) => s.cidr).join("\n");
  }
</script>

<!-- Input Panel -->
<div class="panel">
  <div class="toolbar">
    <span class="field-label">{t("ip.quickSamples")}</span>
    {#each SAMPLES as s}
      <button type="button" class="btn btn-sm" onclick={() => applySample(s)}>
        {s.label}
      </button>
    {/each}
    <div class="toolbar-spacer"></div>
    {#if params.state.cidr.trim() && params.state.ref.trim()}
      <button type="button" class="btn btn-sm" onclick={swapInputs}>
        {t("common.swap")}
      </button>
    {/if}
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        params.state.cidr = "";
        params.state.ref = "";
      }}
    >
      {t("common.clear")}
    </button>
  </div>

  <div class="split-grid">
    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="ip-main-input">{t("ip.mainInput")}</label>
        {#if mainCidr}
          <span class="badge badge-primary">IPv{mainCidr.version} · /{mainCidr.prefix}</span>
        {/if}
      </div>
      <input
        id="ip-main-input"
        type="search"
        class="input mono"
        placeholder={t("ip.mainPlaceholder")}
        autocomplete="off"
        spellcheck="false"
        bind:value={params.state.cidr}
      />
      {#if !mainResult.ok && params.state.cidr.trim()}
        <div class="alert alert-error">{t(mainResult.errorKey, mainResult.errorParams)}</div>
      {/if}
    </div>

    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="ip-ref-input">{t("ip.refInput")}</label>
        {#if refCidr}
          <span class="badge">IPv{refCidr.version} · /{refCidr.prefix}</span>
        {:else if params.state.ref.trim()}
          <span class="badge badge-danger">{t("common.invalid")}</span>
        {/if}
      </div>
      <input
        id="ip-ref-input"
        type="search"
        class="input mono"
        placeholder={t("ip.refPlaceholder")}
        autocomplete="off"
        spellcheck="false"
        bind:value={params.state.ref}
      />
      {#if refResult && !refResult.ok}
        <div class="alert alert-error">{t(refResult.errorKey, refResult.errorParams)}</div>
      {/if}
    </div>
  </div>
</div>

{#if mainCidr && classification}
  <!-- Overview & Classification Panel -->
  <div class="panel section-gap">
    <div class="section-header">
      <div class="section-title-group">
        <span class="section-title">{t("ip.overview")}</span>
        <span class="badge badge-primary mono">{mainCidr.canonicalCidr}</span>
        {#if mainCidr.hasHostBits}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => (params.state.cidr = mainCidr.canonicalCidr)}
            title={t("ip.normalizeHint")}
          >
            {t("ip.useCanonical")}
          </button>
        {/if}
      </div>
      <CopyButton text={mainCidr.canonicalCidr} label={t("ip.copyCidr")} />
    </div>

    {#if mainCidr.hasHostBits}
      <div class="host-bits-note">
        {t("ip.hostBitsNote", { input: mainCidr.inputIpStr, canonical: mainCidr.canonicalCidr })}
      </div>
    {/if}

    <!-- Stat Summary -->
    <div class="stat-grid" style="margin-top: 12px">
      <div class="stat-card">
        <div class="stat-value">/{mainCidr.prefix}</div>
        <div class="stat-label">
          {t("ip.bitsBreakdown", { net: mainCidr.prefix, host: mainCidr.hostBits })}
        </div>
      </div>

      <div class="stat-card">
        <div class="stat-value" title={formatBigInt(mainCidr.totalAddresses)}>
          {formatCountCompact(mainCidr.totalAddresses, mainCidr.hostBits)}
        </div>
        <div class="stat-label">
          {t("ip.totalIps")} (2<sup>{mainCidr.hostBits}</sup>)
        </div>
      </div>

      {#if mainCidr.version === 4}
        <div class="stat-card">
          <div class="stat-value">{formatBigInt(mainCidr.usableHostCount)}</div>
          <div class="stat-label">{t("ip.usableHosts")}</div>
        </div>
      {:else}
        <div class="stat-card">
          <div class="stat-value">
            {#if mainCidr.prefix <= 64}
              {formatCountCompact(1n << BigInt(64 - mainCidr.prefix), 64 - mainCidr.prefix)}
            {:else}
              &lt; 1
            {/if}
          </div>
          <div class="stat-label">{t("ip.ipv6Subnets64")}</div>
        </div>
      {/if}

      <div class="stat-card">
        <div class="stat-value stat-value-sm">{t(classification.addressTypeKey)}</div>
        <div class="stat-label">{t("ip.addressType")}</div>
      </div>
    </div>

    <!-- Properties & Tags -->
    <div class="props-bar">
      <div class="props-row">
        <span class="prop-label">{t("ip.networkProperties")}:</span>
        <span class={badgeClass(classification.addressTypeTone)}>
          {t(classification.addressTypeKey)}
        </span>
        <span class={badgeClass(classification.scopeTone)}>
          {t(classification.scopeKey)}
        </span>
        <span class="badge">{t(classification.routableKey)}</span>
        {#if classification.classfulClass}
          <span class="badge">{classification.classfulClass}</span>
        {/if}
        {#if classification.multicastScopeKey}
          <span class="badge badge-primary">{t(classification.multicastScopeKey)}</span>
        {/if}
      </div>

      {#if classification.tags.length > 0}
        <div class="props-row">
          <span class="prop-label">
            {classification.spansMultiple ? t("ip.spansRanges") : t("ip.matchedRange")}:
          </span>
          {#each classification.tags as tag}
            <span class={badgeClass(tag.tone)}>
              {t(tag.key)}
              {#if tag.rfc}
                <span class="tag-meta">· {tag.rfc}</span>
              {/if}
              {#if tag.extra}
                <span class="tag-meta mono">({tag.extra})</span>
              {/if}
            </span>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Key-Value Table -->
    <div class="table-wrap" style="margin-top: 14px">
      <table class="kv-table ip-kv-table">
        <tbody>
          <tr>
            <th>{t("ip.networkAddress")}</th>
            <td class="mono">
              <div class="val-main">{mainCidr.networkStr}</div>
              {#if mainCidr.expandedNetworkStr && mainCidr.expandedNetworkStr !== mainCidr.networkStr}
                <div class="val-sub">{mainCidr.expandedNetworkStr}</div>
              {/if}
            </td>
            <td class="action-col"><CopyButton text={mainCidr.networkStr} variant="ghost" /></td>
          </tr>

          <tr>
            <th>{mainCidr.version === 4 ? t("ip.broadcastAddress") : t("ip.lastAddress")}</th>
            <td class="mono">
              <div class="val-main">{mainCidr.broadcastStr}</div>
              {#if mainCidr.expandedBroadcastStr && mainCidr.expandedBroadcastStr !== mainCidr.broadcastStr}
                <div class="val-sub">{mainCidr.expandedBroadcastStr}</div>
              {/if}
            </td>
            <td class="action-col"><CopyButton text={mainCidr.broadcastStr} variant="ghost" /></td>
          </tr>

          {#if mainCidr.version === 4}
            <tr>
              <th>{t("ip.usableRange")}</th>
              <td class="mono">
                {mainCidr.firstUsableStr} ~ {mainCidr.lastUsableStr}
              </td>
              <td class="action-col">
                <CopyButton text={`${mainCidr.firstUsableStr} - ${mainCidr.lastUsableStr}`} variant="ghost" />
              </td>
            </tr>
          {/if}

          <tr>
            <th>{t("ip.subnetMask")}</th>
            <td class="mono">{mainCidr.maskStr}</td>
            <td class="action-col"><CopyButton text={mainCidr.maskStr} variant="ghost" /></td>
          </tr>

          <tr>
            <th>{t("ip.wildcardMask")}</th>
            <td class="mono">{mainCidr.wildcardStr}</td>
            <td class="action-col"><CopyButton text={mainCidr.wildcardStr} variant="ghost" /></td>
          </tr>

          <tr>
            <th>{t("ip.totalIps")}</th>
            <td class="mono">
              {formatBigInt(mainCidr.totalAddresses)}
              <span class="val-inline-meta">(2^{mainCidr.hostBits})</span>
            </td>
            <td class="action-col">
              <CopyButton text={mainCidr.totalAddresses.toString()} variant="ghost" />
            </td>
          </tr>

          {#if mainCidr.version === 4}
            <tr>
              <th>{t("ip.usableHosts")}</th>
              <td class="mono">{formatBigInt(mainCidr.usableHostCount)}</td>
              <td class="action-col">
                <CopyButton text={mainCidr.usableHostCount.toString()} variant="ghost" />
              </td>
            </tr>
          {/if}

          <tr>
            <th>{t("ip.intAndHex")}</th>
            <td class="mono">
              <div>{mainCidr.ipDecimal}</div>
              <div class="val-sub">{mainCidr.ipHex}</div>
            </td>
            <td class="action-col"><CopyButton text={mainCidr.ipHex} variant="ghost" /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- Reference CIDR Overlap Panel -->
  {#if overlap && refCidr}
    <div class="panel section-gap">
      <div class="section-header">
        <div class="section-title-group">
          <span class="section-title">{t("ip.overlapTitle")}</span>
          {#if overlap.relation === "version-mismatch"}
            <span class="badge badge-danger">{t("ip.overlapVersionMismatch")}</span>
          {:else if overlap.overlaps}
            <span class="badge badge-success">{t("ip.overlapYes")}</span>
          {:else}
            <span class="badge">{t("ip.overlapNo")}</span>
          {/if}
        </div>
      </div>

      {#if overlap.relation === "version-mismatch"}
        <div class="alert alert-error">
          {t("ip.overlapVersionMismatchDesc", { v1: mainCidr.version, v2: refCidr.version })}
        </div>
      {:else if overlap.overlaps}
        <div class="overlap-banner overlap-banner-yes">
          {#if overlap.relation === "identical"}
            {t("ip.overlapIdenticalDesc", { a: mainCidr.canonicalCidr, b: refCidr.canonicalCidr })}
          {:else if overlap.relation === "main-contains-ref"}
            {t("ip.overlapMainContainsRef", { a: mainCidr.canonicalCidr, b: refCidr.canonicalCidr })}
          {:else}
            {t("ip.overlapRefContainsMain", { a: mainCidr.canonicalCidr, b: refCidr.canonicalCidr })}
          {/if}
        </div>

        <div class="table-wrap" style="margin-top: 12px">
          <table class="kv-table ip-kv-table">
            <tbody>
              <tr>
                <th>{t("ip.overlapCidr")}</th>
                <td class="mono">{overlap.overlapCidr}</td>
                <td class="action-col"><CopyButton text={overlap.overlapCidr ?? ""} variant="ghost" /></td>
              </tr>
              <tr>
                <th>{t("ip.overlapRange")}</th>
                <td class="mono">{overlap.overlapStartStr} ~ {overlap.overlapEndStr}</td>
                <td class="action-col">
                  <CopyButton text={`${overlap.overlapStartStr} - ${overlap.overlapEndStr}`} variant="ghost" />
                </td>
              </tr>
              <tr>
                <th>{t("ip.overlapCount")}</th>
                <td class="mono">
                  {formatBigInt(overlap.overlapCount ?? 0n)}
                  <span class="val-inline-meta">(2^{overlap.overlapHostBits})</span>
                </td>
                <td class="action-col">
                  <CopyButton text={(overlap.overlapCount ?? 0n).toString()} variant="ghost" />
                </td>
              </tr>
              <tr>
                <th>{t("ip.overlapCoverage")}</th>
                <td class="mono">
                  {t("ip.coverageMain")}: <strong>{overlap.mainCoveragePct}</strong>
                  <span class="val-sep">·</span>
                  {t("ip.coverageRef")}: <strong>{overlap.refCoveragePct}</strong>
                </td>
                <td class="action-col"></td>
              </tr>
            </tbody>
          </table>
        </div>
      {:else}
        <div class="overlap-banner overlap-banner-no">
          <span>{t("ip.overlapDisjointDesc", { a: mainCidr.canonicalCidr, b: refCidr.canonicalCidr })}</span>
          {#if overlap.adjacent}
            <span class="badge badge-primary">{t("ip.adjacent")}</span>
          {/if}
          {#if overlap.canMergeSupernet}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => {
                if (overlap?.canMergeSupernet) {
                  params.state.cidr = overlap.canMergeSupernet;
                }
              }}
            >
              {t("ip.mergeSupernet", { cidr: overlap.canMergeSupernet })}
            </button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <!-- Binary Representation Panel -->
  <div class="panel section-gap">
    <div class="section-header">
      <span class="section-title">{t("ip.binaryTitle")}</span>
      <div class="bit-legend">
        <span class="legend-item">
          <span class="legend-swatch legend-net"></span>
          {t("ip.networkBits")} ({mainCidr.prefix})
        </span>
        <span class="legend-item">
          <span class="legend-swatch legend-host"></span>
          {t("ip.hostBits")} ({mainCidr.hostBits})
        </span>
      </div>
    </div>

    <div class="binary-list">
      {#each binaryRows as row (row.id)}
        <div class="binary-row">
          <div class="binary-row-head">
            <span class="field-label">{row.label}</span>
            <CopyButton text={row.plain} variant="ghost" />
          </div>
          <div class="binary-groups" class:binary-groups-v6={mainCidr.version === 6}>
            {#each row.groups as group, gIdx}
              <div class="bit-group">
                <div class="bit-cells mono">
                  {#each group.bits.split("") as bit, bIdx}
                    {@const globalIdx = group.startBitIndex + bIdx}
                    {@const isNet = globalIdx < mainCidr.prefix}
                    <span class="bit-char" class:bit-net={isNet} class:bit-host={!isNet}>{bit}</span>
                  {/each}
                </div>
                <div class="bit-group-meta mono">
                  {#if mainCidr.version === 4}
                    {group.decimal}
                  {:else}
                    #{gIdx + 1} · {group.hex}
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/each}
    </div>
  </div>

  <!-- Split Subnets Panel -->
  <div class="panel section-gap">
    <div class="section-header">
      <div class="section-title-group">
        <span class="section-title">{t("ip.splitTitle")}</span>
        <div class="segmented">
          {#each [2, 4, 8] as const as count}
            <button type="button" class:active={splitParts === count} onclick={() => (params.state.split = count)}>
              {t("ip.splitParts", { count })}
            </button>
          {/each}
        </div>
        {#if splitResult && splitResult.ok}
          <span class="badge mono">/{mainCidr.prefix} → /{splitResult.newPrefix}</span>
        {/if}
      </div>
      {#if splitResult && splitResult.ok}
        <CopyButton getText={allSplitCidrsText} label={t("ip.copyAllSubnets")} />
      {/if}
    </div>

    {#if splitResult && !splitResult.ok}
      <div class="alert alert-error">
        {t("ip.splitNotEnoughBits", {
          prefix: mainCidr.prefix,
          parts: splitParts,
          needed: splitResult.neededBits,
        })}
      </div>
    {:else if splitResult && splitResult.ok}
      <div class="table-wrap" style="margin-top: 12px">
        <table class="kv-table split-table">
          <thead>
            <tr>
              <th style="width: 44px">#</th>
              <th>{t("ip.subnetCidr")}</th>
              <th>{t("ip.networkAddress")}</th>
              <th>{mainCidr.version === 4 ? t("ip.broadcastAddress") : t("ip.lastAddress")}</th>
              <th>{t("ip.totalIps")}</th>
              <th style="width: 84px"></th>
            </tr>
          </thead>
          <tbody>
            {#each splitResult.subnets as sub (sub.index)}
              <tr>
                <td class="mono muted-cell split-idx">#{sub.index}</td>
                <td class="mono split-cidr">
                  <button
                    type="button"
                    class="cidr-link mono"
                    onclick={() => loadSubnet(sub.cidr)}
                    title={t("ip.clickToInspect")}
                  >
                    <span>{sub.cidr}</span>
                    <Icon name="chevron-down" size={12} class="cidr-link-icon" />
                  </button>
                </td>
                <td class="mono split-meta" data-label={t("ip.networkAddress")}>{sub.networkStr}</td>
                <td
                  class="mono split-meta"
                  data-label={mainCidr.version === 4 ? t("ip.broadcastAddress") : t("ip.lastAddress")}
                >
                  {sub.broadcastStr}
                </td>
                <td
                  class="mono split-meta"
                  data-label={t("ip.totalIps")}
                  title={formatBigInt(sub.totalAddresses)}
                >
                  {formatCountCompact(sub.totalAddresses, sub.hostBits)}
                </td>
                <td class="action-col">
                  <CopyButton text={sub.cidr} variant="ghost" />
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>

  <!-- Extend Network (Supernet) Panel -->
  <div class="panel section-gap">
    <div class="section-header">
      <div class="section-title-group">
        <span class="section-title">{t("ip.extendTitle")}</span>
        <div class="segmented">
          {#each [2, 4, 8] as const as factor}
            <button
              type="button"
              class:active={extendFactor === factor}
              onclick={() => (params.state.extend = factor)}
            >
              ×{factor}
            </button>
          {/each}
        </div>
        {#if extendResult && extendResult.ok}
          <span class="badge mono">/{mainCidr.prefix} → /{extendResult.data.newPrefix}</span>
        {/if}
      </div>
      {#if extendResult && extendResult.ok}
        <div class="section-title-group">
          <button
            type="button"
            class="btn btn-sm btn-primary"
            onclick={() => {
              if (extendResult && extendResult.ok) {
                loadSubnet(extendResult.data.supernet.canonicalCidr);
              }
            }}
          >
            {t("ip.extendApply")}
          </button>
          <CopyButton text={extendResult.data.supernet.canonicalCidr} label={t("ip.copyCidr")} />
        </div>
      {/if}
    </div>

    {#if extendResult && !extendResult.ok}
      <div class="alert alert-error">
        {t("ip.extendNotEnoughBits", {
          prefix: mainCidr.prefix,
          factor: extendFactor,
          needed: extendResult.neededBits,
        })}
      </div>
    {:else if extendResult && extendResult.ok}
      {@const ext = extendResult.data.supernet}
      <div class="table-wrap" style="margin-top: 12px">
        <table class="kv-table ip-kv-table">
          <tbody>
            <tr>
              <th>{t("ip.extendCidr")}</th>
              <td class="mono">
                <div class="extend-diff">
                  <span class="diff-old">{mainCidr.canonicalCidr}</span>
                  <span class="diff-arrow">→</span>
                  <button
                    type="button"
                    class="cidr-link mono"
                    onclick={() => loadSubnet(ext.canonicalCidr)}
                    title={t("ip.clickToInspect")}
                  >
                    <span>{ext.canonicalCidr}</span>
                    <Icon name="chevron-down" size={12} class="cidr-link-icon" />
                  </button>
                </div>
              </td>
              <td class="action-col"><CopyButton text={ext.canonicalCidr} variant="ghost" /></td>
            </tr>

            <tr>
              <th>{t("ip.networkAddress")}</th>
              <td class="mono">
                <div class="extend-diff">
                  <span class="diff-old">{mainCidr.networkStr}</span>
                  <span class="diff-arrow">→</span>
                  <span class="diff-new" class:diff-changed={ext.networkStr !== mainCidr.networkStr}>
                    {ext.networkStr}
                  </span>
                </div>
              </td>
              <td class="action-col"><CopyButton text={ext.networkStr} variant="ghost" /></td>
            </tr>

            <tr>
              <th>{ext.version === 4 ? t("ip.broadcastAddress") : t("ip.lastAddress")}</th>
              <td class="mono">
                <div class="extend-diff">
                  <span class="diff-old">{mainCidr.broadcastStr}</span>
                  <span class="diff-arrow">→</span>
                  <span class="diff-new" class:diff-changed={ext.broadcastStr !== mainCidr.broadcastStr}>
                    {ext.broadcastStr}
                  </span>
                </div>
              </td>
              <td class="action-col"><CopyButton text={ext.broadcastStr} variant="ghost" /></td>
            </tr>

            {#if ext.version === 4}
              <tr>
                <th>{t("ip.usableRange")}</th>
                <td class="mono">
                  <div class="extend-diff">
                    <span class="diff-old">{mainCidr.firstUsableStr} ~ {mainCidr.lastUsableStr}</span>
                    <span class="diff-arrow">→</span>
                    <span class="diff-new diff-changed">{ext.firstUsableStr} ~ {ext.lastUsableStr}</span>
                  </div>
                </td>
                <td class="action-col">
                  <CopyButton text={`${ext.firstUsableStr} - ${ext.lastUsableStr}`} variant="ghost" />
                </td>
              </tr>
            {/if}

            <tr>
              <th>{t("ip.subnetMask")}</th>
              <td class="mono">
                <div class="extend-diff">
                  <span class="diff-old">{mainCidr.maskStr}</span>
                  <span class="diff-arrow">→</span>
                  <span class="diff-new diff-changed">{ext.maskStr}</span>
                </div>
              </td>
              <td class="action-col"><CopyButton text={ext.maskStr} variant="ghost" /></td>
            </tr>

            <tr>
              <th>{t("ip.totalIps")}</th>
              <td class="mono">
                <div class="extend-diff">
                  <span class="diff-old">{formatBigInt(mainCidr.totalAddresses)}</span>
                  <span class="diff-arrow">→</span>
                  <span class="diff-new diff-changed">
                    {formatBigInt(ext.totalAddresses)}
                    <span class="val-inline-meta">(2^{ext.hostBits})</span>
                  </span>
                </div>
              </td>
              <td class="action-col">
                <CopyButton text={ext.totalAddresses.toString()} variant="ghost" />
              </td>
            </tr>

            {#if ext.version === 4}
              <tr>
                <th>{t("ip.usableHosts")}</th>
                <td class="mono">
                  <div class="extend-diff">
                    <span class="diff-old">{formatBigInt(mainCidr.usableHostCount)}</span>
                    <span class="diff-arrow">→</span>
                    <span class="diff-new diff-changed">{formatBigInt(ext.usableHostCount)}</span>
                  </div>
                </td>
                <td class="action-col">
                  <CopyButton text={ext.usableHostCount.toString()} variant="ghost" />
                </td>
              </tr>
            {/if}

            <tr>
              <th>{t("ip.extendAddedSubnets")}</th>
              <td>
                <div class="sibling-list">
                  {#each extendResult.data.siblingCidrs as sib}
                    <button
                      type="button"
                      class="badge badge-primary mono sibling-btn"
                      onclick={() => loadSubnet(sib)}
                      title={t("ip.clickToInspect")}
                    >
                      {sib}
                    </button>
                  {/each}
                </div>
              </td>
              <td class="action-col">
                <CopyButton text={extendResult.data.siblingCidrs.join("\n")} variant="ghost" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    {/if}
  </div>
{:else if !params.state.cidr.trim()}
  <div class="panel section-gap empty-state">
    <p>{t("ip.emptyHint")}</p>
  </div>
{/if}

<style>
  .section-gap {
    margin-top: 14px;
  }

  .section-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .section-title-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .section-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }

  .host-bits-note {
    margin-top: 10px;
    padding: 8px 11px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 12.5px;
  }

  .stat-value-sm {
    font-size: 16px;
    font-family: var(--font-sans);
    line-height: 1.5;
  }

  .props-bar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 14px;
    padding: 10px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .props-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .prop-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    margin-right: 4px;
  }

  .tag-meta {
    opacity: 0.85;
    font-weight: 400;
  }

  .table-wrap {
    overflow-x: auto;
  }

  .ip-kv-table th {
    width: 190px;
    white-space: nowrap;
  }

  .ip-kv-table td {
    word-break: normal;
    overflow-wrap: anywhere;
  }

  .val-main {
    color: var(--text);
  }

  .val-sub {
    font-size: 12px;
    color: var(--text-muted);
    margin-top: 2px;
  }

  .val-inline-meta {
    color: var(--text-muted);
    font-size: 12px;
    margin-left: 6px;
  }

  .val-sep {
    margin: 0 8px;
    color: var(--text-muted);
  }

  .action-col {
    width: 1%;
    text-align: right;
    white-space: nowrap;
  }

  .split-table td {
    word-break: normal;
    white-space: nowrap;
  }

  /* Overlap */
  .overlap-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    font-size: 13px;
  }

  .overlap-banner-yes {
    background: var(--success-soft);
    color: var(--success);
  }

  .overlap-banner-no {
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--text-secondary);
  }

  /* Binary */
  .bit-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .legend-swatch {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    display: inline-block;
  }

  .legend-net {
    background: var(--primary-soft);
    border: 1px solid var(--primary);
  }

  .legend-host {
    background: var(--bg-subtle);
    border: 1px solid var(--border-strong);
  }

  .binary-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 12px;
  }

  .binary-row {
    padding: 10px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .binary-row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }

  .binary-groups {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .binary-groups-v6 {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
    gap: 8px;
  }

  .bit-group {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .bit-cells {
    display: inline-flex;
    align-items: center;
    border-radius: 4px;
    overflow: hidden;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    width: fit-content;
  }

  .bit-char {
    display: inline-block;
    padding: 3px 1.5px;
    font-size: 12.5px;
    line-height: 1.2;
    letter-spacing: 0.02em;
  }

  .bit-char:first-child {
    padding-left: 5px;
  }

  .bit-char:last-child {
    padding-right: 5px;
  }

  .bit-net {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 700;
  }

  .bit-host {
    color: var(--text-muted);
  }

  .bit-group-meta {
    font-size: 11px;
    color: var(--text-muted);
    padding-left: 2px;
  }

  /* Split Table */
  .muted-cell {
    color: var(--text-muted);
  }

  .cidr-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
    margin: -2px -6px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--primary);
    font-weight: 600;
    text-align: left;
  }

  .cidr-link:hover {
    background: var(--primary-soft);
  }

  .sibling-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .extend-diff {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 6px;
  }

  .diff-old {
    color: var(--text-muted);
  }

  .diff-arrow {
    color: var(--text-muted);
    user-select: none;
  }

  .diff-new {
    color: var(--text);
  }

  .diff-changed {
    font-weight: 600;
  }

  .sibling-btn {
    border: none;
    cursor: pointer;
    transition: filter 0.15s;
  }

  .sibling-btn:hover {
    filter: brightness(0.92);
  }

  :global(.cidr-link-icon) {
    transform: rotate(-90deg);
    opacity: 0.7;
  }

  .empty-state {
    text-align: center;
    color: var(--text-muted);
    padding: 32px 16px;
  }

  .empty-state p {
    margin: 0;
  }

  @media (max-width: 640px) {
    .stat-card :global(.stat-value) {
      font-size: 16px;
      overflow-wrap: anywhere;
    }

    .ip-kv-table,
    .ip-kv-table tbody {
      display: block;
      width: 100%;
    }

    .ip-kv-table tr {
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: center;
      gap: 4px 8px;
      padding: 10px 2px;
      border-bottom: 1px solid var(--border);
    }

    .ip-kv-table tr:last-child {
      border-bottom: none;
    }

    .ip-kv-table th {
      grid-column: 1;
      grid-row: 1;
      width: auto;
      padding: 0;
      border: none;
      background: transparent;
      white-space: normal;
      font-size: 12px;
    }

    .ip-kv-table td.action-col {
      grid-column: 2;
      grid-row: 1;
      width: auto;
      padding: 0;
      border: none;
    }

    .ip-kv-table td:not(.action-col) {
      grid-column: 1 / -1;
      grid-row: 2;
      padding: 2px 0 0;
      border: none;
      font-size: 13.5px;
    }

    .split-table,
    .split-table tbody {
      display: block;
      width: 100%;
    }

    .split-table thead {
      display: none;
    }

    .split-table tbody tr {
      display: grid;
      grid-template-columns: auto 1fr auto;
      align-items: center;
      gap: 4px 8px;
      padding: 10px 2px;
      border-bottom: 1px solid var(--border);
    }

    .split-table tbody tr:last-child {
      border-bottom: none;
    }

    .split-table td {
      padding: 0;
      border: none;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .split-table td.split-idx {
      grid-column: 1;
      grid-row: 1;
      font-size: 12px;
    }

    .split-table td.split-cidr {
      grid-column: 2;
      grid-row: 1;
    }

    .split-table td.action-col {
      grid-column: 3;
      grid-row: 1;
      width: auto;
    }

    .split-table td.split-meta {
      grid-column: 1 / -1;
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      font-size: 12.5px;
      text-align: right;
    }

    .split-table td.split-meta::before {
      content: attr(data-label);
      color: var(--text-muted);
      font-family: var(--font-sans);
      font-size: 12px;
      flex-shrink: 0;
      text-align: left;
    }

    .binary-groups-v6 {
      grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    }

    .binary-groups-v6 .bit-char {
      font-size: 11px;
      padding: 2px 1px;
    }
  }
</style>

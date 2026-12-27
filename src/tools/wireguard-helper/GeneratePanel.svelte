<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadBytes } from "../cryptography/bytes";
  import QrModal from "./QrModal.svelte";
  import {
    buildZipArchive,
    createDefaultSpoke,
    generateHubSpokeConfigs,
    generateP2pConfigs,
    type ClientRouteMode,
    type GeneratedConfFile,
    type HubInput,
    type NatPreset,
    type P2pPeerInput,
    type SpokeInput,
  } from "./wg-config";
  import {
    generateKeyPair,
    generatePresharedKey,
    tryDerivePublicKey,
  } from "./wg-crypto";

  interface Props {
    onOpenInEditor?: (content: string, filename: string) => void;
  }

  let { onOpenInEditor }: Props = $props();

  type TopologyMode = "hub-spoke" | "p2p";
  let topology = $state<TopologyMode>("hub-spoke");

  // Shared options
  let enableIPv6 = $state(false);
  let usePresharedKey = $state(true);
  let mtu = $state("");

  // Point-to-Point state
  const initA = generateKeyPair();
  const initB = generateKeyPair();
  let p2pPsk = $state(generatePresharedKey());
  let p2pKeepalive = $state("25");
  let peerA = $state<P2pPeerInput>({
    name: "site-a",
    privateKey: initA.privateKey,
    addressV4: "10.10.0.1/30",
    addressV6: "fd10:10::1/64",
    listenPort: "51820",
    endpointHost: "site-a.example.com",
    extraSubnets: "",
    dns: "",
    natPreset: "none",
    wanInterface: "eth0",
  });
  let peerB = $state<P2pPeerInput>({
    name: "site-b",
    privateKey: initB.privateKey,
    addressV4: "10.10.0.2/30",
    addressV6: "fd10:10::2/64",
    listenPort: "51820",
    endpointHost: "",
    extraSubnets: "",
    dns: "",
    natPreset: "none",
    wanInterface: "eth0",
  });

  // Hub-and-Spoke state
  const initHub = generateKeyPair();
  let hub = $state<HubInput>({
    name: "wg0",
    privateKey: initHub.privateKey,
    endpointHost: "vpn.example.com",
    listenPort: "51820",
    addressV4: "10.8.0.1/24",
    addressV6: "fd08:8::1/64",
    enableIPv6: false,
    dns: "1.1.1.1",
    mtu: "",
    natPreset: "nftables",
    wanInterface: "eth0",
    extraServerSubnets: "",
  });

  function createInitialSpokes(): SpokeInput[] {
    const list: SpokeInput[] = [];
    list.push(createDefaultSpoke(0, "10.8.0.1/24", "fd08:8::1/64", list));
    list.push(createDefaultSpoke(1, "10.8.0.1/24", "fd08:8::1/64", list));
    return list;
  }

  let spokes = $state<SpokeInput[]>(createInitialSpokes());

  // Selected output tab
  let selectedFileId = $state<string>("");

  // QR modal
  let qrOpen = $state(false);
  let qrTitle = $state("");
  let qrContent = $state("");

  const generated = $derived.by<{ files: GeneratedConfFile[]; error: string }>(() => {
    try {
      if (topology === "p2p") {
        const files = generateP2pConfigs({
          peerA,
          peerB,
          enableIPv6,
          usePresharedKey,
          presharedKey: p2pPsk,
          mtu,
          persistentKeepalive: p2pKeepalive,
        });
        return { files, error: "" };
      } else {
        const files = generateHubSpokeConfigs(
          { ...hub, enableIPv6, mtu },
          spokes,
          usePresharedKey,
        );
        return { files, error: "" };
      }
    } catch (e) {
      return {
        files: [],
        error: e instanceof Error ? e.message : String(e),
      };
    }
  });

  const activeFile = $derived.by<GeneratedConfFile | null>(() => {
    if (generated.files.length === 0) return null;
    const found = generated.files.find((f) => f.id === selectedFileId);
    return found ?? generated.files[0];
  });

  function addSpoke() {
    const next = createDefaultSpoke(spokes.length, hub.addressV4, hub.addressV6, spokes);
    spokes = [...spokes, next];
  }

  function removeSpoke(id: string) {
    if (spokes.length <= 1) return;
    spokes = spokes.filter((s) => s.id !== id);
  }

  function regenerateAllKeys() {
    if (topology === "p2p") {
      peerA.privateKey = generateKeyPair().privateKey;
      peerB.privateKey = generateKeyPair().privateKey;
      p2pPsk = generatePresharedKey();
    } else {
      hub.privateKey = generateKeyPair().privateKey;
      spokes = spokes.map((s) => ({
        ...s,
        privateKey: generateKeyPair().privateKey,
        presharedKey: generatePresharedKey(),
      }));
    }
  }

  function downloadSingle(file: GeneratedConfFile) {
    const bytes = new TextEncoder().encode(file.content);
    downloadBytes(bytes, file.filename, "text/plain;charset=utf-8");
  }

  function downloadAllZip() {
    if (generated.files.length === 0) return;
    const zipBytes = buildZipArchive(
      generated.files.map((f) => ({ filename: f.filename, content: f.content })),
    );
    const zipName = topology === "p2p" ? "wireguard-p2p.zip" : "wireguard-hub-spoke.zip";
    downloadBytes(zipBytes, zipName, "application/zip");
  }

  function openQr(file: GeneratedConfFile) {
    qrTitle = file.filename;
    qrContent = file.content;
    qrOpen = true;
  }

  function roleBadge(role: GeneratedConfFile["role"]): string {
    if (role === "hub") return t("wg.role.hub");
    if (role === "spoke") return t("wg.role.spoke");
    return t("wg.role.peer");
  }

  const natOptions: { value: NatPreset; labelKey: string }[] = [
    { value: "none", labelKey: "wg.nat.none" },
    { value: "iptables", labelKey: "wg.nat.iptables" },
    { value: "nftables", labelKey: "wg.nat.nftables" },
  ];

  const routeOptions: { value: ClientRouteMode; labelKey: string }[] = [
    { value: "full", labelKey: "wg.route.full" },
    { value: "subnet", labelKey: "wg.route.subnet" },
    { value: "custom", labelKey: "wg.route.custom" },
  ];
</script>

<div class="gen-layout">
  <!-- Top Topology & Global Options Bar -->
  <div class="toolbar gen-toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={topology === "hub-spoke"}
        onclick={() => (topology = "hub-spoke")}
      >
        {t("wg.topo.hubSpoke")}
      </button>
      <button
        type="button"
        class:active={topology === "p2p"}
        onclick={() => (topology = "p2p")}
      >
        {t("wg.topo.p2p")}
      </button>
    </div>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={enableIPv6} />
      <span>{t("wg.opt.enableIPv6")}</span>
    </label>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={usePresharedKey} />
      <span>{t("wg.opt.usePsk")}</span>
    </label>

    <div class="inline-mini">
      <span class="mini-label">MTU</span>
      <input
        class="input mono mini-input"
        type="text"
        bind:value={mtu}
        placeholder="1420"
      />
    </div>

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-sm" onclick={regenerateAllKeys}>
      <Icon name="refresh" size={13} />
      <span>{t("wg.gen.regenAllKeys")}</span>
    </button>
  </div>

  <p class="topo-hint">
    {topology === "hub-spoke" ? t("wg.topo.hubSpokeDesc") : t("wg.topo.p2pDesc")}
  </p>

  {#if topology === "p2p"}
    <!-- Point-to-Point Forms -->
    <div class="p2p-shared-row">
      <div class="field-group">
        <label class="field-label" for="p2p-keepalive">PersistentKeepalive ({t("wg.common.seconds")})</label>
        <input id="p2p-keepalive" class="input mono" type="text" bind:value={p2pKeepalive} placeholder="25" />
      </div>
      {#if usePresharedKey}
        <div class="field-group p2p-psk-col">
          <div class="field-header">
            <label class="field-label" for="p2p-psk">PresharedKey</label>
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              onclick={() => (p2pPsk = generatePresharedKey())}
            >
              <Icon name="refresh" size={12} />
              <span>{t("wg.keys.regenPsk")}</span>
            </button>
          </div>
          <input id="p2p-psk" class="input mono" type="text" bind:value={p2pPsk} spellcheck="false" />
        </div>
      {/if}
    </div>

    <div class="split-grid">
      {#each [
        { label: "Peer A", peer: peerA },
        { label: "Peer B", peer: peerB },
      ] as item (item.label)}
        {@const pub = tryDerivePublicKey(item.peer.privateKey)}
        <div class="config-card">
          <div class="card-head">
            <span class="card-title">{item.label}</span>
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              onclick={() => (item.peer.privateKey = generateKeyPair().privateKey)}
            >
              <Icon name="refresh" size={12} />
              <span>{t("wg.gen.regenKey")}</span>
            </button>
          </div>

          <div class="form-grid-2">
            <div class="field-group">
              <span class="field-label">{t("wg.field.name")}</span>
              <input class="input" type="text" bind:value={item.peer.name} />
            </div>
            <div class="field-group">
              <span class="field-label">ListenPort</span>
              <input class="input mono" type="text" bind:value={item.peer.listenPort} placeholder="51820" />
            </div>
            <div class="field-group">
              <span class="field-label">{t("wg.field.tunnelIpv4")}</span>
              <input class="input mono" type="text" bind:value={item.peer.addressV4} placeholder="10.10.0.1/30" />
            </div>
            {#if enableIPv6}
              <div class="field-group">
                <span class="field-label">{t("wg.field.tunnelIpv6")}</span>
                <input class="input mono" type="text" bind:value={item.peer.addressV6} placeholder="fd10:10::1/64" />
              </div>
            {/if}
            <div class="field-group">
              <span class="field-label">{t("wg.field.endpointHost")}</span>
              <input
                class="input mono"
                type="text"
                bind:value={item.peer.endpointHost}
                placeholder={t("wg.field.endpointHostPh")}
              />
            </div>
            <div class="field-group">
              <span class="field-label">{t("wg.field.extraSubnets")}</span>
              <input
                class="input mono"
                type="text"
                bind:value={item.peer.extraSubnets}
                placeholder="192.168.1.0/24"
              />
            </div>
            <div class="field-group">
              <span class="field-label">{t("wg.field.natPreset")}</span>
              <select class="select" bind:value={item.peer.natPreset}>
                {#each natOptions as opt}
                  <option value={opt.value}>{t(opt.labelKey)}</option>
                {/each}
              </select>
            </div>
            {#if item.peer.natPreset !== "none"}
              <div class="field-group">
                <span class="field-label">{t("wg.field.wanIface")}</span>
                <input class="input mono" type="text" bind:value={item.peer.wanInterface} placeholder="eth0" />
              </div>
            {:else}
              <div class="field-group">
                <span class="field-label">DNS ({t("wg.common.optional")})</span>
                <input class="input mono" type="text" bind:value={item.peer.dns} placeholder="1.1.1.1" />
              </div>
            {/if}
          </div>

          <div class="field-group">
            <span class="field-label">PrivateKey</span>
            <input class="input mono" type="text" bind:value={item.peer.privateKey} spellcheck="false" />
            {#if pub}
              <div class="derived-inline mono">PublicKey: {pub}</div>
            {:else}
              <div class="derived-inline is-invalid">{t("wg.err.invalidKey")}</div>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  {:else}
    <!-- Hub-and-Spoke Forms -->
    {@const hubPub = tryDerivePublicKey(hub.privateKey)}
    <div class="config-card">
      <div class="card-head">
        <div class="card-title-row">
          <span class="badge badge-primary">{t("wg.role.hub")}</span>
          <span class="card-title">{t("wg.hub.title")}</span>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => (hub.privateKey = generateKeyPair().privateKey)}
        >
          <Icon name="refresh" size={12} />
          <span>{t("wg.gen.regenKey")}</span>
        </button>
      </div>

      <div class="form-grid-3">
        <div class="field-group">
          <span class="field-label">{t("wg.field.name")}</span>
          <input class="input" type="text" bind:value={hub.name} placeholder="wg0" />
        </div>
        <div class="field-group">
          <span class="field-label">{t("wg.field.serverEndpoint")}</span>
          <input class="input mono" type="text" bind:value={hub.endpointHost} placeholder="vpn.example.com" />
        </div>
        <div class="field-group">
          <span class="field-label">ListenPort</span>
          <input class="input mono" type="text" bind:value={hub.listenPort} placeholder="51820" />
        </div>
        <div class="field-group">
          <span class="field-label">{t("wg.field.tunnelIpv4")}</span>
          <input class="input mono" type="text" bind:value={hub.addressV4} placeholder="10.8.0.1/24" />
        </div>
        {#if enableIPv6}
          <div class="field-group">
            <span class="field-label">{t("wg.field.tunnelIpv6")}</span>
            <input class="input mono" type="text" bind:value={hub.addressV6} placeholder="fd08:8::1/64" />
          </div>
        {/if}
        <div class="field-group">
          <span class="field-label">{t("wg.field.defaultDns")}</span>
          <input class="input mono" type="text" bind:value={hub.dns} placeholder="1.1.1.1, 8.8.8.8" />
        </div>
        <div class="field-group">
          <span class="field-label">{t("wg.field.natPreset")}</span>
          <select class="select" bind:value={hub.natPreset}>
            {#each natOptions as opt}
              <option value={opt.value}>{t(opt.labelKey)}</option>
            {/each}
          </select>
        </div>
        {#if hub.natPreset !== "none"}
          <div class="field-group">
            <span class="field-label">{t("wg.field.wanIface")}</span>
            <input class="input mono" type="text" bind:value={hub.wanInterface} placeholder="eth0" />
          </div>
        {/if}
        <div class="field-group">
          <span class="field-label">{t("wg.field.hubLanSubnets")}</span>
          <input
            class="input mono"
            type="text"
            bind:value={hub.extraServerSubnets}
            placeholder="192.168.10.0/24"
          />
        </div>
      </div>

      <div class="field-group">
        <span class="field-label">PrivateKey</span>
        <input class="input mono" type="text" bind:value={hub.privateKey} spellcheck="false" />
        {#if hubPub}
          <div class="derived-inline mono">PublicKey: {hubPub}</div>
        {:else}
          <div class="derived-inline is-invalid">{t("wg.err.invalidKey")}</div>
        {/if}
      </div>
    </div>

    <!-- Spokes List -->
    <div class="spokes-section">
      <div class="spokes-head">
        <div class="card-title-row">
          <span class="card-title">{t("wg.spoke.listTitle")}</span>
          <span class="badge">{spokes.length}</span>
        </div>
        <button type="button" class="btn btn-sm btn-primary" onclick={addSpoke}>
          <Icon name="plus" size={14} />
          <span>{t("wg.spoke.add")}</span>
        </button>
      </div>

      <div class="spokes-grid">
        {#each spokes as spoke, idx (spoke.id)}
          {@const spokePub = tryDerivePublicKey(spoke.privateKey)}
          <div class="config-card spoke-card">
            <div class="card-head">
              <div class="card-title-row">
                <span class="badge">{t("wg.role.spoke")} #{idx + 1}</span>
                <input
                  class="input input-inline"
                  type="text"
                  bind:value={spoke.name}
                  placeholder={`client-${idx + 1}`}
                />
              </div>
              <div class="card-actions">
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  title={t("wg.gen.regenKey")}
                  onclick={() => {
                    spoke.privateKey = generateKeyPair().privateKey;
                    spoke.presharedKey = generatePresharedKey();
                  }}
                >
                  <Icon name="refresh" size={13} />
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-danger"
                  disabled={spokes.length <= 1}
                  onclick={() => removeSpoke(spoke.id)}
                  title={t("common.delete")}
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
            </div>

            <div class="form-grid-2">
              <div class="field-group">
                <span class="field-label">{t("wg.field.tunnelIpv4")}</span>
                <input class="input mono" type="text" bind:value={spoke.addressV4} />
              </div>
              {#if enableIPv6}
                <div class="field-group">
                  <span class="field-label">{t("wg.field.tunnelIpv6")}</span>
                  <input class="input mono" type="text" bind:value={spoke.addressV6} />
                </div>
              {/if}
              <div class="field-group">
                <span class="field-label">{t("wg.field.routeMode")}</span>
                <select class="select" bind:value={spoke.routeMode}>
                  {#each routeOptions as opt}
                    <option value={opt.value}>{t(opt.labelKey)}</option>
                  {/each}
                </select>
              </div>
              <div class="field-group">
                <span class="field-label">PersistentKeepalive</span>
                <input class="input mono" type="text" bind:value={spoke.persistentKeepalive} placeholder="25" />
              </div>
              {#if spoke.routeMode === "custom"}
                <div class="field-group span-2">
                  <span class="field-label">{t("wg.field.customAllowedIps")}</span>
                  <input
                    class="input mono"
                    type="text"
                    bind:value={spoke.customAllowedIPs}
                    placeholder="10.8.0.0/24, 192.168.1.0/24"
                  />
                </div>
              {/if}
              <div class="field-group span-2">
                <span class="field-label">{t("wg.field.spokeExtraSubnets")}</span>
                <input
                  class="input mono"
                  type="text"
                  bind:value={spoke.extraSubnets}
                  placeholder={t("wg.field.spokeExtraSubnetsPh")}
                />
              </div>
            </div>

            <div class="derived-inline mono">
              {#if spokePub}
                PublicKey: {spokePub}
              {:else}
                <span class="is-invalid">{t("wg.err.invalidKey")}</span>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}

  <!-- Generated Configs Output -->
  <div class="output-section">
    <div class="output-head">
      <div class="card-title-row">
        <Icon name="file-text" size={16} />
        <span class="card-title">{t("wg.gen.outputTitle")}</span>
        <span class="badge badge-success">{generated.files.length}</span>
      </div>
      {#if generated.files.length > 1}
        <button type="button" class="btn btn-sm btn-primary" onclick={downloadAllZip}>
          <Icon name="download" size={14} />
          <span>{t("wg.gen.downloadAllZip")}</span>
        </button>
      {/if}
    </div>

    {#if generated.error}
      <div class="alert alert-error">{generated.error}</div>
    {:else if activeFile}
      <div class="file-tabs">
        {#each generated.files as file (file.id)}
          <button
            type="button"
            class="file-tab"
            class:active={activeFile.id === file.id}
            onclick={() => (selectedFileId = file.id)}
          >
            <span class="badge" class:badge-primary={file.role === "hub"}>{roleBadge(file.role)}</span>
            <span class="mono">{file.filename}</span>
          </button>
        {/each}
      </div>

      <div class="file-preview-card">
        <div class="file-preview-bar">
          <div class="file-meta">
            <strong class="mono">{activeFile.filename}</strong>
            <span class="badge">{activeFile.address}</span>
          </div>
          <div class="file-actions">
            <CopyButton text={activeFile.content} />
            <button type="button" class="btn btn-sm" onclick={() => downloadSingle(activeFile)}>
              <Icon name="download" size={14} />
              <span>{t("wg.common.download")}</span>
            </button>
            <button type="button" class="btn btn-sm" onclick={() => openQr(activeFile)}>
              <Icon name="qr-code" size={14} />
              <span>{t("wg.common.qr")}</span>
            </button>
            {#if onOpenInEditor}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => onOpenInEditor?.(activeFile.content, activeFile.filename)}
              >
                <Icon name="pencil" size={13} />
                <span>{t("wg.gen.openInEditor")}</span>
              </button>
            {/if}
          </div>
        </div>
        <pre class="conf-pre mono">{activeFile.content}</pre>
      </div>
    {/if}
  </div>
</div>

<QrModal
  open={qrOpen}
  title={qrTitle}
  content={qrContent}
  onClose={() => (qrOpen = false)}
/>

<style>
  .gen-layout {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .gen-toolbar {
    margin-bottom: 0;
  }

  .topo-hint {
    margin: -6px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .inline-mini {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .mini-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .mini-input {
    width: 78px;
    padding: 4px 8px;
    font-size: 12px;
  }

  .p2p-shared-row {
    display: grid;
    grid-template-columns: 200px 1fr;
    gap: 12px;
    align-items: end;
  }

  @media (max-width: 720px) {
    .p2p-shared-row {
      grid-template-columns: 1fr;
    }
  }

  .config-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .card-title-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .card-title {
    font-size: 14px;
    font-weight: 600;
  }

  .card-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .input-inline {
    width: 150px;
    padding: 4px 8px;
    font-size: 13px;
    font-weight: 600;
  }

  .form-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .form-grid-3 {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }

  .span-2 {
    grid-column: span 2;
  }

  @media (max-width: 820px) {
    .form-grid-3 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 560px) {
    .form-grid-2,
    .form-grid-3 {
      grid-template-columns: 1fr;
    }
    .span-2 {
      grid-column: span 1;
    }
  }

  .derived-inline {
    font-size: 11px;
    color: var(--text-muted);
    word-break: break-all;
  }

  .derived-inline.is-invalid,
  .is-invalid {
    color: var(--danger);
  }

  .spokes-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .spokes-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .spokes-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  @media (max-width: 900px) {
    .spokes-grid {
      grid-template-columns: 1fr;
    }
  }

  .output-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 6px;
    border-top: 1px solid var(--border);
  }

  .output-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .file-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .file-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    transition:
      border-color 0.15s,
      background 0.15s,
      color 0.15s;
  }

  .file-tab:hover {
    background: var(--bg-subtle);
  }

  .file-tab.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--text);
  }

  .file-preview-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg);
    overflow: hidden;
  }

  .file-preview-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 10px 12px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .file-meta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .file-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .conf-pre {
    margin: 0;
    padding: 14px;
    overflow-x: auto;
    white-space: pre;
    line-height: 1.6;
    font-size: 13px;
    color: var(--text);
  }
</style>

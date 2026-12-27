<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadBytes } from "../cryptography/bytes";
  import QrModal from "./QrModal.svelte";
  import {
    createEmptyInterface,
    createEmptyPeer,
    createPeerId,
    createSampleServerConfig,
    parseWgConfig,
    sanitizeFilename,
    serializeWgConfig,
    suggestNextClientAddresses,
    toHostAllowedIps,
    withSubnetPrefix,
    type ClientRouteMode,
    type WgConfig,
  } from "./wg-config";
  import {
    generateKeyPair,
    generatePresharedKey,
    tryDerivePublicKey,
  } from "./wg-crypto";

  interface Props {
    initialText?: string;
    initialFilename?: string;
  }

  let { initialText = $bindable(""), initialFilename = $bindable("wg0.conf") }: Props = $props();

  let config = $state<WgConfig>({
    headerComments: [],
    iface: createEmptyInterface(),
    peers: [],
  });
  let filename = $state("wg0.conf");
  let rawMode = $state(false);
  let rawDraft = $state("");
  let parseWarnings = $state<string[]>([]);
  let showHooks = $state(false);
  let showImportBox = $state(true);
  let importText = $state("");
  let fileInputEl = $state<HTMLInputElement | null>(null);

  // Add Client Peer Wizard state
  let wizardOpen = $state(false);
  let wizName = $state("");
  let wizClientIpv4 = $state("");
  let wizClientIpv6 = $state("");
  let wizServerEndpoint = $state("");
  let wizRouteMode = $state<ClientRouteMode>("full");
  let wizCustomAllowedIPs = $state("");
  let wizDns = $state("1.1.1.1");
  let wizKeepalive = $state("25");
  let wizUsePsk = $state(true);
  let wizClientPrivKey = $state("");
  let wizPsk = $state("");
  let wizError = $state("");

  interface AddedClientConf {
    id: string;
    name: string;
    filename: string;
    address: string;
    content: string;
  }
  let addedClients = $state<AddedClientConf[]>([]);

  // QR modal
  let qrOpen = $state(false);
  let qrTitle = $state("");
  let qrContent = $state("");

  // Sync incoming text from Generator tab
  $effect(() => {
    if (initialText) {
      loadFromText(initialText, initialFilename || "wg0.conf");
      initialText = "";
    }
  });

  const serializedConfig = $derived.by(() => serializeWgConfig(config));
  const ifacePublicKey = $derived.by(() => tryDerivePublicKey(config.iface.privateKey));
  const hasContent = $derived.by(
    () =>
      Boolean(config.iface.privateKey.trim()) ||
      Boolean(config.iface.address.trim()) ||
      config.peers.length > 0,
  );

  function loadFromText(text: string, name?: string) {
    const { config: parsed, warnings } = parseWgConfig(text);
    config = parsed;
    parseWarnings = warnings;
    if (name) filename = name;
    showImportBox = false;
    rawMode = false;
    showHooks =
      parsed.iface.preUp.length > 0 ||
      parsed.iface.postUp.length > 0 ||
      parsed.iface.preDown.length > 0 ||
      parsed.iface.postDown.length > 0;
  }

  function handleApplyImport() {
    if (!importText.trim()) return;
    loadFromText(importText);
    importText = "";
  }

  function handleLoadSample() {
    loadFromText(createSampleServerConfig(), "wg0.conf");
    addedClients = [];
  }

  async function handleFileUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      const content = await f.text();
      loadFromText(content, f.name);
      addedClients = [];
    }
    input.value = "";
  }

  function toggleRawMode() {
    if (!rawMode) {
      rawDraft = serializedConfig;
      rawMode = true;
    } else {
      const { config: parsed, warnings } = parseWgConfig(rawDraft);
      config = parsed;
      parseWarnings = warnings;
      rawMode = false;
    }
  }

  function clearAll() {
    config = {
      headerComments: [],
      iface: createEmptyInterface(),
      peers: [],
    };
    parseWarnings = [];
    addedClients = [];
    wizardOpen = false;
    showImportBox = true;
    rawMode = false;
  }

  function addManualPeer() {
    config.peers = [...config.peers, createEmptyPeer(`peer-${config.peers.length + 1}`)];
  }

  function removePeer(id: string) {
    config.peers = config.peers.filter((p) => p.id !== id);
  }

  function openClientWizard() {
    const next = suggestNextClientAddresses(config);
    wizName = `client-${config.peers.length + 1}`;
    wizClientIpv4 = next.ipv4 ? next.ipv4.split("/")[0] : "";
    wizClientIpv6 = next.ipv6 ? next.ipv6.split("/")[0] : "";
    if (!wizServerEndpoint) {
      const port = config.iface.listenPort.trim() || "51820";
      wizServerEndpoint = `vpn.example.com:${port}`;
    }
    wizRouteMode = "full";
    wizCustomAllowedIPs = [next.ipv4Subnet, next.ipv6Subnet].filter(Boolean).join(", ");
    wizClientPrivKey = generateKeyPair().privateKey;
    wizPsk = generatePresharedKey();
    wizError = "";
    wizardOpen = true;
  }

  function confirmAddClient() {
    wizError = "";
    const clientPub = tryDerivePublicKey(wizClientPrivKey);
    if (!clientPub) {
      wizError = t("wg.err.invalidKey");
      return;
    }

    const hostParts: string[] = [];
    if (wizClientIpv4.trim()) {
      const v4 = wizClientIpv4.trim();
      hostParts.push(v4.includes("/") ? v4 : `${v4}/32`);
    }
    if (wizClientIpv6.trim()) {
      const v6 = wizClientIpv6.trim();
      hostParts.push(v6.includes("/") ? v6 : `${v6}/128`);
    }

    if (hostParts.length === 0) {
      wizError = t("wg.edit.errNoClientIp");
      return;
    }

    const peerAllowedOnServer = toHostAllowedIps(hostParts.join(", "));
    const clientInterfaceAddr = config.iface.address.trim()
      ? withSubnetPrefix(hostParts.join(", "), config.iface.address)
      : hostParts.join(", ");
    const psk = wizUsePsk ? wizPsk.trim() : "";
    const clientName = wizName.trim() || `client-${config.peers.length + 1}`;

    // 1. Append new [Peer] to server config
    config.peers = [
      ...config.peers,
      {
        id: createPeerId(),
        name: clientName,
        publicKey: clientPub,
        presharedKey: psk,
        allowedIPs: peerAllowedOnServer,
        endpoint: "",
        persistentKeepalive: "",
        extra: [],
      },
    ];

    // 2. Build companion client wg.conf
    const nextInfo = suggestNextClientAddresses(config);
    const hasIpv6 = Boolean(wizClientIpv6.trim());
    let clientAllowedIPs: string;
    if (wizRouteMode === "full") {
      clientAllowedIPs = hasIpv6 ? "0.0.0.0/0, ::/0" : "0.0.0.0/0";
    } else if (wizRouteMode === "subnet") {
      clientAllowedIPs =
        [nextInfo.ipv4Subnet, hasIpv6 ? nextInfo.ipv6Subnet : undefined]
          .filter(Boolean)
          .join(", ") || "0.0.0.0/0";
    } else {
      clientAllowedIPs = wizCustomAllowedIPs.trim() || "0.0.0.0/0";
    }

    const serverPub = ifacePublicKey ?? "<SERVER_PUBLIC_KEY>";
    const clientCfg: WgConfig = {
      headerComments: [`WireGuard Client: ${clientName}`],
      iface: {
        ...createEmptyInterface(),
        privateKey: wizClientPrivKey.trim(),
        address: clientInterfaceAddr,
        dns: wizDns.trim(),
        mtu: config.iface.mtu.trim(),
      },
      peers: [
        {
          id: createPeerId(),
          name: "Server",
          publicKey: serverPub,
          presharedKey: psk,
          allowedIPs: clientAllowedIPs,
          endpoint: wizServerEndpoint.trim(),
          persistentKeepalive: wizKeepalive.trim(),
          extra: [],
        },
      ],
    };

    const clientFile: AddedClientConf = {
      id: createPeerId(),
      name: clientName,
      filename: sanitizeFilename(clientName, "client"),
      address: clientInterfaceAddr,
      content: serializeWgConfig(clientCfg),
    };

    addedClients = [clientFile, ...addedClients];
    wizardOpen = false;
  }

  function downloadText(content: string, name: string) {
    const bytes = new TextEncoder().encode(content);
    downloadBytes(bytes, name || "wg0.conf", "text/plain;charset=utf-8");
  }

  function openQr(title: string, content: string) {
    qrTitle = title;
    qrContent = content;
    qrOpen = true;
  }

  function linesToText(lines: string[]): string {
    return lines.join("\n");
  }

  function textToLines(text: string): string[] {
    return text
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
</script>

<div class="edit-layout">
  <!-- Top Action Toolbar -->
  <div class="toolbar edit-toolbar">
    <input
      bind:this={fileInputEl}
      type="file"
      accept=".conf,.txt"
      class="sr-only"
      onchange={handleFileUpload}
    />
    <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
      <Icon name="upload" size={13} />
      <span>{t("wg.common.importFile")}</span>
    </button>
    <button type="button" class="btn btn-sm" onclick={() => (showImportBox = !showImportBox)}>
      <Icon name="file-text" size={13} />
      <span>{t("wg.edit.pasteConf")}</span>
    </button>
    <button type="button" class="btn btn-sm" onclick={handleLoadSample}>
      <Icon name="sparkles" size={13} />
      <span>{t("wg.edit.loadSample")}</span>
    </button>

    <div class="toolbar-spacer"></div>

    {#if hasContent}
      <button type="button" class="btn btn-sm" onclick={toggleRawMode}>
        <Icon name={rawMode ? "settings" : "code"} size={13} />
        <span>{rawMode ? t("wg.edit.applyRaw") : t("wg.edit.rawMode")}</span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={clearAll}>
        <Icon name="trash" size={13} />
        <span>{t("common.clear")}</span>
      </button>
    {/if}
  </div>

  <!-- Paste / Import Box -->
  {#if showImportBox}
    <div class="import-card">
      <div class="field-group">
        <label class="field-label" for="wg-import-ta">{t("wg.edit.importLabel")}</label>
        <textarea
          id="wg-import-ta"
          class="textarea mono import-ta"
          bind:value={importText}
          placeholder={t("wg.edit.importPh")}
          spellcheck="false"
        ></textarea>
      </div>
      <div class="import-actions">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          onclick={handleApplyImport}
          disabled={!importText.trim()}
        >
          <Icon name="check" size={14} />
          <span>{t("wg.edit.parseAndEdit")}</span>
        </button>
        {#if hasContent}
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showImportBox = false)}>
            {t("common.cancel")}
          </button>
        {/if}
      </div>
    </div>
  {/if}

  {#if parseWarnings.length > 0}
    <div class="alert alert-warning">
      <strong>{t("wg.edit.warnings")}:</strong>
      <ul class="warn-list">
        {#each parseWarnings as w}
          <li>{w}</li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if rawMode}
    <div class="section-card">
      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="wg-raw-ta">{t("wg.edit.rawMode")}</label>
          <button type="button" class="btn btn-sm btn-primary" onclick={toggleRawMode}>
            <Icon name="check" size={13} />
            <span>{t("wg.edit.applyRaw")}</span>
          </button>
        </div>
        <textarea
          id="wg-raw-ta"
          class="textarea mono raw-ta"
          bind:value={rawDraft}
          spellcheck="false"
        ></textarea>
      </div>
    </div>
  {:else if hasContent || !showImportBox}
    <!-- [Interface] Editor -->
    <div class="section-card">
      <div class="card-head">
        <div class="card-title-row">
          <span class="badge badge-primary">[Interface]</span>
          <span class="card-title">{t("wg.edit.ifaceTitle")}</span>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => (config.iface.privateKey = generateKeyPair().privateKey)}
        >
          <Icon name="refresh" size={12} />
          <span>{t("wg.gen.regenKey")}</span>
        </button>
      </div>

      <div class="field-group">
        <span class="field-label">PrivateKey</span>
        <input
          class="input mono"
          type="text"
          bind:value={config.iface.privateKey}
          placeholder="PrivateKey (Base64)"
          spellcheck="false"
        />
        {#if ifacePublicKey}
          <div class="pubkey-bar">
            <span class="mono pubkey-text">PublicKey: {ifacePublicKey}</span>
            <CopyButton text={ifacePublicKey} label={t("wg.edit.copyPub")} />
          </div>
        {:else if config.iface.privateKey.trim()}
          <div class="derived-err">{t("wg.err.invalidKey")}</div>
        {/if}
      </div>

      <div class="form-grid-3">
        <div class="field-group">
          <span class="field-label">Address</span>
          <input class="input mono" type="text" bind:value={config.iface.address} placeholder="10.8.0.1/24" />
        </div>
        <div class="field-group">
          <span class="field-label">ListenPort</span>
          <input class="input mono" type="text" bind:value={config.iface.listenPort} placeholder="51820" />
        </div>
        <div class="field-group">
          <span class="field-label">DNS</span>
          <input class="input mono" type="text" bind:value={config.iface.dns} placeholder="1.1.1.1" />
        </div>
        <div class="field-group">
          <span class="field-label">MTU</span>
          <input class="input mono" type="text" bind:value={config.iface.mtu} placeholder="1420" />
        </div>
        <div class="field-group">
          <span class="field-label">Table</span>
          <input class="input mono" type="text" bind:value={config.iface.table} placeholder="auto / off" />
        </div>
        <div class="field-group">
          <span class="field-label">FwMark</span>
          <input class="input mono" type="text" bind:value={config.iface.fwMark} placeholder="0xca6c" />
        </div>
      </div>

      <div class="iface-extras-row">
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={config.iface.saveConfig} />
          <span>SaveConfig = true</span>
        </label>
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showHooks = !showHooks)}>
          <Icon name={showHooks ? "chevron-down" : "chevron-right"} size={14} />
          <span>{t("wg.edit.hooksToggle")}</span>
        </button>
      </div>

      {#if showHooks}
        <div class="form-grid-2">
          <div class="field-group">
            <span class="field-label">PreUp</span>
            <textarea
              class="textarea mono hook-ta"
              value={linesToText(config.iface.preUp)}
              oninput={(e) => (config.iface.preUp = textToLines(e.currentTarget.value))}
              spellcheck="false"
            ></textarea>
          </div>
          <div class="field-group">
            <span class="field-label">PostUp</span>
            <textarea
              class="textarea mono hook-ta"
              value={linesToText(config.iface.postUp)}
              oninput={(e) => (config.iface.postUp = textToLines(e.currentTarget.value))}
              spellcheck="false"
            ></textarea>
          </div>
          <div class="field-group">
            <span class="field-label">PreDown</span>
            <textarea
              class="textarea mono hook-ta"
              value={linesToText(config.iface.preDown)}
              oninput={(e) => (config.iface.preDown = textToLines(e.currentTarget.value))}
              spellcheck="false"
            ></textarea>
          </div>
          <div class="field-group">
            <span class="field-label">PostDown</span>
            <textarea
              class="textarea mono hook-ta"
              value={linesToText(config.iface.postDown)}
              oninput={(e) => (config.iface.postDown = textToLines(e.currentTarget.value))}
              spellcheck="false"
            ></textarea>
          </div>
        </div>
      {/if}
    </div>

    <!-- Peers Section -->
    <div class="peers-section">
      <div class="card-head">
        <div class="card-title-row">
          <span class="card-title">[Peer] {t("wg.edit.peersTitle")}</span>
          <span class="badge">{config.peers.length}</span>
        </div>
        <div class="card-actions">
          <button type="button" class="btn btn-sm btn-primary" onclick={openClientWizard}>
            <Icon name="plus" size={14} />
            <span>{t("wg.edit.addClientWizard")}</span>
          </button>
          <button type="button" class="btn btn-sm" onclick={addManualPeer}>
            <Icon name="plus" size={13} />
            <span>{t("wg.edit.addEmptyPeer")}</span>
          </button>
        </div>
      </div>

      <!-- Quick Add Client Peer Wizard -->
      {#if wizardOpen}
        {@const wizPub = tryDerivePublicKey(wizClientPrivKey)}
        <div class="wizard-card">
          <div class="card-head">
            <div class="card-title-row">
              <Icon name="sparkles" size={15} />
              <span class="card-title">{t("wg.edit.wizardTitle")}</span>
            </div>
            <button type="button" class="btn btn-sm btn-ghost" onclick={() => (wizardOpen = false)}>
              <Icon name="x" size={14} />
            </button>
          </div>
          <p class="wizard-desc">{t("wg.edit.wizardDesc")}</p>

          <div class="form-grid-3">
            <div class="field-group">
              <span class="field-label">{t("wg.field.clientName")}</span>
              <input class="input" type="text" bind:value={wizName} placeholder="client-1" />
            </div>
            <div class="field-group">
              <span class="field-label">{t("wg.field.clientIpv4")}</span>
              <input class="input mono" type="text" bind:value={wizClientIpv4} placeholder="10.8.0.4" />
            </div>
            <div class="field-group">
              <span class="field-label">{t("wg.field.clientIpv6")}</span>
              <input class="input mono" type="text" bind:value={wizClientIpv6} placeholder="fd08:8::4" />
            </div>
            <div class="field-group">
              <span class="field-label">{t("wg.field.serverEndpoint")}</span>
              <input class="input mono" type="text" bind:value={wizServerEndpoint} placeholder="vpn.example.com:51820" />
            </div>
            <div class="field-group">
              <span class="field-label">{t("wg.field.routeMode")}</span>
              <select class="select" bind:value={wizRouteMode}>
                <option value="full">{t("wg.route.full")}</option>
                <option value="subnet">{t("wg.route.subnet")}</option>
                <option value="custom">{t("wg.route.custom")}</option>
              </select>
            </div>
            <div class="field-group">
              <span class="field-label">DNS</span>
              <input class="input mono" type="text" bind:value={wizDns} placeholder="1.1.1.1" />
            </div>
            {#if wizRouteMode === "custom"}
              <div class="field-group span-2">
                <span class="field-label">{t("wg.field.customAllowedIps")}</span>
                <input class="input mono" type="text" bind:value={wizCustomAllowedIPs} />
              </div>
            {/if}
            <div class="field-group">
              <span class="field-label">PersistentKeepalive</span>
              <input class="input mono" type="text" bind:value={wizKeepalive} placeholder="25" />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="field-group">
              <div class="field-header">
                <span class="field-label">{t("wg.edit.clientPrivKey")}</span>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  onclick={() => (wizClientPrivKey = generateKeyPair().privateKey)}
                >
                  <Icon name="refresh" size={12} />
                </button>
              </div>
              <input class="input mono" type="text" bind:value={wizClientPrivKey} spellcheck="false" />
              {#if wizPub}
                <div class="derived-inline mono">PublicKey: {wizPub}</div>
              {/if}
            </div>
            <div class="field-group">
              <div class="field-header">
                <label class="checkbox-label">
                  <input type="checkbox" bind:checked={wizUsePsk} />
                  <span>PresharedKey</span>
                </label>
                {#if wizUsePsk}
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    onclick={() => (wizPsk = generatePresharedKey())}
                  >
                    <Icon name="refresh" size={12} />
                  </button>
                {/if}
              </div>
              <input
                class="input mono"
                type="text"
                bind:value={wizPsk}
                disabled={!wizUsePsk}
                spellcheck="false"
              />
            </div>
          </div>

          {#if wizError}
            <div class="alert alert-error">{wizError}</div>
          {/if}

          <div class="wizard-actions">
            <button type="button" class="btn btn-primary btn-sm" onclick={confirmAddClient}>
              <Icon name="check" size={14} />
              <span>{t("wg.edit.confirmAddClient")}</span>
            </button>
            <button type="button" class="btn btn-sm btn-ghost" onclick={() => (wizardOpen = false)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      {/if}

      <!-- Newly Generated Companion Client Configs -->
      {#if addedClients.length > 0}
        <div class="added-clients-box">
          <div class="added-clients-head">
            <Icon name="check-circle" size={15} />
            <span>{t("wg.edit.generatedClientsTitle", { count: addedClients.length })}</span>
          </div>
          {#each addedClients as client (client.id)}
            <div class="file-preview-card">
              <div class="file-preview-bar">
                <div class="file-meta">
                  <span class="badge badge-success">{t("wg.edit.newClientBadge")}</span>
                  <strong class="mono">{client.filename}</strong>
                  <span class="badge">{client.address}</span>
                </div>
                <div class="file-actions">
                  <CopyButton text={client.content} />
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={() => downloadText(client.content, client.filename)}
                  >
                    <Icon name="download" size={14} />
                    <span>{t("wg.common.download")}</span>
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={() => openQr(client.filename, client.content)}
                  >
                    <Icon name="qr-code" size={14} />
                    <span>{t("wg.common.qr")}</span>
                  </button>
                </div>
              </div>
              <pre class="conf-pre mono">{client.content}</pre>
            </div>
          {/each}
        </div>
      {/if}

      <!-- Existing Peers List -->
      {#if config.peers.length === 0}
        <div class="empty-peers">{t("wg.edit.noPeers")}</div>
      {:else}
        <div class="peers-list">
          {#each config.peers as peer, idx (peer.id)}
            <div class="section-card peer-card">
              <div class="card-head">
                <div class="card-title-row">
                  <span class="badge">Peer #{idx + 1}</span>
                  <input
                    class="input input-inline"
                    type="text"
                    bind:value={peer.name}
                    placeholder={t("wg.edit.peerNamePh")}
                  />
                </div>
                <button
                  type="button"
                  class="btn btn-sm btn-danger"
                  onclick={() => removePeer(peer.id)}
                  title={t("common.delete")}
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>

              <div class="form-grid-2">
                <div class="field-group span-2">
                  <span class="field-label">PublicKey</span>
                  <input
                    class="input mono"
                    type="text"
                    bind:value={peer.publicKey}
                    placeholder="PublicKey (Base64)"
                    spellcheck="false"
                  />
                </div>
                <div class="field-group">
                  <span class="field-label">AllowedIPs</span>
                  <input
                    class="input mono"
                    type="text"
                    bind:value={peer.allowedIPs}
                    placeholder="10.8.0.2/32"
                  />
                </div>
                <div class="field-group">
                  <span class="field-label">Endpoint ({t("wg.common.optional")})</span>
                  <input
                    class="input mono"
                    type="text"
                    bind:value={peer.endpoint}
                    placeholder="host:51820"
                  />
                </div>
                <div class="field-group">
                  <div class="field-header">
                    <span class="field-label">PresharedKey ({t("wg.common.optional")})</span>
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      onclick={() => (peer.presharedKey = generatePresharedKey())}
                    >
                      <Icon name="refresh" size={12} />
                      <span>{t("wg.keys.regenPsk")}</span>
                    </button>
                  </div>
                  <input
                    class="input mono"
                    type="text"
                    bind:value={peer.presharedKey}
                    spellcheck="false"
                  />
                </div>
                <div class="field-group">
                  <span class="field-label">PersistentKeepalive ({t("wg.common.optional")})</span>
                  <input
                    class="input mono"
                    type="text"
                    bind:value={peer.persistentKeepalive}
                    placeholder="25"
                  />
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Live Serialized Output -->
    <div class="output-section">
      <div class="file-preview-card">
        <div class="file-preview-bar">
          <div class="file-meta">
            <Icon name="file-text" size={15} />
            <span class="card-title">{t("wg.edit.outputTitle")}</span>
            <input
              class="input mono filename-input"
              type="text"
              bind:value={filename}
              aria-label="Filename"
            />
          </div>
          <div class="file-actions">
            <CopyButton text={serializedConfig} />
            <button
              type="button"
              class="btn btn-sm btn-primary"
              onclick={() => downloadText(serializedConfig, filename)}
            >
              <Icon name="download" size={14} />
              <span>{t("wg.common.download")}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => openQr(filename, serializedConfig)}
            >
              <Icon name="qr-code" size={14} />
              <span>{t("wg.common.qr")}</span>
            </button>
          </div>
        </div>
        <pre class="conf-pre mono">{serializedConfig}</pre>
      </div>
    </div>
  {/if}
</div>

<QrModal
  open={qrOpen}
  title={qrTitle}
  content={qrContent}
  onClose={() => (qrOpen = false)}
/>

<style>
  .edit-layout {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .edit-toolbar {
    margin-bottom: 0;
  }

  .import-card,
  .section-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .import-ta {
    min-height: 150px;
  }

  .raw-ta {
    min-height: 340px;
  }

  .hook-ta {
    min-height: 70px;
  }

  .import-actions,
  .wizard-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .alert-warning {
    background: var(--warning-soft);
    color: var(--warning);
    border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
  }

  .warn-list {
    margin: 4px 0 0;
    padding-left: 18px;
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
    gap: 6px;
    flex-wrap: wrap;
  }

  .pubkey-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .pubkey-text {
    font-size: 12px;
    color: var(--primary);
    word-break: break-all;
  }

  .derived-inline {
    font-size: 11px;
    color: var(--text-muted);
    word-break: break-all;
  }

  .derived-err {
    font-size: 12px;
    color: var(--danger);
  }

  .iface-extras-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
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

  .peers-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .peers-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .empty-peers {
    padding: 20px;
    text-align: center;
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-md);
    color: var(--text-muted);
    font-size: 13px;
  }

  .input-inline {
    width: 180px;
    padding: 4px 8px;
    font-size: 13px;
    font-weight: 600;
  }

  .filename-input {
    width: 150px;
    padding: 4px 8px;
    font-size: 12px;
  }

  .wizard-card {
    background: var(--bg);
    border: 1.5px solid var(--primary);
    border-radius: var(--radius-md);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .wizard-desc {
    margin: -4px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .added-clients-box {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border-radius: var(--radius-md);
    background: var(--success-soft);
    border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);
  }

  .added-clients-head {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--success);
  }

  .output-section {
    padding-top: 6px;
    border-top: 1px solid var(--border);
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

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
  }
</style>

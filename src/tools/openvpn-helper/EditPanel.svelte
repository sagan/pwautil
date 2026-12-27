<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadBytes } from "../cryptography/bytes";
  import {
    createEmptyOvpnConfig,
    createSampleClientConf,
    createSampleServerConf,
    parseOvpnConfig,
    serializeOvpnConfig,
    type InlineBlockTag,
    type OpenVpnVersion,
    type OvpnConfig,
  } from "./ovpn-config";
  import {
    generateEmptyCrlPem,
    generateOpenVpnPki,
    generateOpenVpnStaticKey,
    generateStandaloneCa,
    generateStandaloneCertAndKey,
    generateStandaloneKeyPem,
    getFfdhe2048DhPem,
    inspectCertPem,
    type CertSummary,
    type OvpnKeyPreset,
  } from "./ovpn-crypto";

  interface Props {
    initialText?: string;
    initialFilename?: string;
    onSendToClientGen?: (payload: {
      serverConf: string;
      caKeyPem: string;
      version: OpenVpnVersion;
      ccdClientNames: string[];
    }) => void;
  }

  let {
    initialText = $bindable(""),
    initialFilename = $bindable("server.conf"),
    onSendToClientGen,
  }: Props = $props();

  let config = $state<OvpnConfig>(createEmptyOvpnConfig("server"));
  let filename = $state("server.conf");
  let detectedVersion = $state<OpenVpnVersion>("2.6");
  let parseWarnings = $state<string[]>([]);
  let rawMode = $state(false);
  let rawDraft = $state("");
  let showImportBox = $state(true);
  let importText = $state("");
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let expandedInline = $state<Partial<Record<InlineBlockTag, boolean>>>({});

  // Parsed X.509 summaries for inline <ca> and <cert>
  let caSummary = $state<CertSummary | null>(null);
  let certSummary = $state<CertSummary | null>(null);

  // Inline cert/key generation state
  const KEY_PRESETS: readonly OvpnKeyPreset[] = ["EC-P256", "EC-P384", "RSA-2048", "RSA-4096"];
  let genKeyPreset = $state<OvpnKeyPreset>("EC-P256");
  let sessionCaKeyPem = $state("");
  let generatingTag = $state<InlineBlockTag | "all" | null>(null);
  let certGenNotice = $state("");
  let certGenError = $state("");

  const PRIMARY_BLOCKS: {
    tag: InlineBlockTag;
    fileKey: "caFile" | "certFile" | "keyFile" | "dh" | "tlsCryptFile" | "tlsAuthFile" | "crlVerifyFile";
    label: string;
  }[] = [
    { tag: "ca", fileKey: "caFile", label: "CA Certificate (<ca>)" },
    { tag: "cert", fileKey: "certFile", label: "Certificate (<cert>)" },
    { tag: "key", fileKey: "keyFile", label: "Private Key (<key>)" },
    { tag: "dh", fileKey: "dh", label: "DH Parameters (<dh>)" },
    { tag: "tls-crypt", fileKey: "tlsCryptFile", label: "TLS Crypt Key (<tls-crypt>)" },
    { tag: "tls-auth", fileKey: "tlsAuthFile", label: "TLS Auth Key (<tls-auth>)" },
    { tag: "crl-verify", fileKey: "crlVerifyFile", label: "CRL Verify (<crl-verify>)" },
  ];

  // Sync incoming text from Generator tabs
  $effect(() => {
    if (initialText) {
      loadFromText(initialText, initialFilename || "server.conf");
      initialText = "";
    }
  });

  // Update X.509 summaries when inline <ca> or <cert> changes
  $effect(() => {
    const caPem = config.inlineBlocks.ca ?? "";
    const certPem = config.inlineBlocks.cert ?? "";
    void inspectCertPem(caPem).then((res) => {
      caSummary = res;
    });
    void inspectCertPem(certPem).then((res) => {
      certSummary = res;
    });
  });

  const serializedConfig = $derived.by(() => serializeOvpnConfig(config));

  function loadFromText(text: string, name?: string) {
    const parsed = parseOvpnConfig(text);
    config = parsed.config;
    parseWarnings = parsed.warnings;
    detectedVersion = parsed.detectedVersion;
    if (name) {
      filename = name;
    } else {
      filename = parsed.config.role === "client" ? "client.conf" : "server.conf";
    }
    showImportBox = false;
    rawMode = false;
  }

  function handleApplyImport() {
    if (!importText.trim()) return;
    loadFromText(importText);
    importText = "";
  }

  async function handleFileUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      loadFromText(await f.text(), f.name);
    }
    input.value = "";
  }

  function toggleRawMode() {
    if (!rawMode) {
      rawDraft = serializedConfig;
      rawMode = true;
    } else {
      const parsed = parseOvpnConfig(rawDraft);
      config = parsed.config;
      parseWarnings = parsed.warnings;
      detectedVersion = parsed.detectedVersion;
      rawMode = false;
    }
  }

  function clearAll() {
    config = createEmptyOvpnConfig("server");
    parseWarnings = [];
    rawMode = false;
    showImportBox = true;
  }

  function downloadCurrent() {
    const content = rawMode ? rawDraft : serializedConfig;
    const bytes = new TextEncoder().encode(content);
    downloadBytes(bytes, filename.trim() || "openvpn.conf", "text/plain;charset=utf-8");
  }

  // List mutators
  function addRemote() {
    config.remotes = [...config.remotes, { host: "", port: "1194", proto: "" }];
  }
  function removeRemote(idx: number) {
    config.remotes = config.remotes.filter((_, i) => i !== idx);
  }
  function addPush(preset = "") {
    config.pushes = [...config.pushes, preset];
  }
  function removePush(idx: number) {
    config.pushes = config.pushes.filter((_, i) => i !== idx);
  }
  function addRoute() {
    config.routes = [...config.routes, ""];
  }
  function removeRoute(idx: number) {
    config.routes = config.routes.filter((_, i) => i !== idx);
  }
  function addExtra() {
    config.extra = [...config.extra, { key: "", value: "" }];
  }
  function removeExtra(idx: number) {
    config.extra = config.extra.filter((_, i) => i !== idx);
  }

  async function uploadInlinePem(tag: InlineBlockTag, e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      const txt = (await f.text()).trim();
      config.inlineBlocks = { ...config.inlineBlocks, [tag]: txt };
      expandedInline = { ...expandedInline, [tag]: true };
    }
    input.value = "";
  }

  function clearInlineBlock(tag: InlineBlockTag) {
    const next = { ...config.inlineBlocks };
    delete next[tag];
    config.inlineBlocks = next;
  }

  async function generateAllInlineCerts() {
    generatingTag = "all";
    certGenError = "";
    certGenNotice = "";
    try {
      const pki = await generateOpenVpnPki({
        caCn: "OpenVPN-CA",
        serverCn: config.role === "server" ? "openvpn-server" : "openvpn-client",
        keyPreset: genKeyPreset,
      });
      sessionCaKeyPem = pki.caKeyPem;
      let certPem = pki.serverCertPem;
      let keyPem = pki.serverKeyPem;
      if (config.role === "client") {
        const res = await generateStandaloneCertAndKey({
          role: "client",
          cn: "openvpn-client",
          keyPreset: genKeyPreset,
          caCertPem: pki.caCertPem,
          caKeyPem: pki.caKeyPem,
        });
        certPem = res.certPem;
        keyPem = res.keyPem;
      }
      config.caFile = "";
      config.certFile = "";
      config.keyFile = "";
      config.tlsCryptFile = "";
      config.inlineBlocks = {
        ...config.inlineBlocks,
        ca: pki.caCertPem,
        cert: certPem,
        key: keyPem,
        "tls-crypt": pki.tlsStaticKey,
      };
      certGenNotice = t("ovpn.edit.genAllDone");
    } catch (e) {
      certGenError = e instanceof Error ? e.message : String(e);
    } finally {
      generatingTag = null;
    }
  }

  async function generateInlineBlock(tag: InlineBlockTag) {
    generatingTag = tag;
    certGenError = "";
    certGenNotice = "";
    try {
      if (tag === "ca") {
        const { caCertPem, caKeyPem } = await generateStandaloneCa({
          cn: "OpenVPN-CA",
          keyPreset: genKeyPreset,
        });
        sessionCaKeyPem = caKeyPem;
        config.caFile = "";
        config.inlineBlocks = { ...config.inlineBlocks, ca: caCertPem };
        certGenNotice = t("ovpn.edit.genCaDone");
      } else if (tag === "cert") {
        const res = await generateStandaloneCertAndKey({
          role: config.role,
          cn: config.role === "server" ? "openvpn-server" : "openvpn-client",
          keyPreset: genKeyPreset,
          caCertPem: config.inlineBlocks.ca,
          caKeyPem: sessionCaKeyPem,
        });
        config.certFile = "";
        config.keyFile = "";
        config.inlineBlocks = {
          ...config.inlineBlocks,
          cert: res.certPem,
          key: res.keyPem,
        };
        certGenNotice = res.signedByCa
          ? t("ovpn.edit.genCertCaSigned")
          : t("ovpn.edit.genCertSelfSigned");
      } else if (tag === "key") {
        const keyPem = await generateStandaloneKeyPem(genKeyPreset);
        config.keyFile = "";
        config.inlineBlocks = { ...config.inlineBlocks, key: keyPem };
        certGenNotice = t("ovpn.edit.genKeyDone");
      } else if (tag === "dh") {
        config.dh = "";
        config.inlineBlocks = { ...config.inlineBlocks, dh: getFfdhe2048DhPem() };
        certGenNotice = t("ovpn.edit.genDhDone");
      } else if (tag === "tls-crypt") {
        config.tlsCryptFile = "";
        config.inlineBlocks = { ...config.inlineBlocks, "tls-crypt": generateOpenVpnStaticKey() };
        certGenNotice = t("ovpn.edit.genTlsKeyDone");
      } else if (tag === "tls-auth") {
        config.tlsAuthFile = "";
        if (!config.keyDirection) {
          config.keyDirection = config.role === "server" ? "0" : "1";
        }
        config.inlineBlocks = { ...config.inlineBlocks, "tls-auth": generateOpenVpnStaticKey() };
        certGenNotice = t("ovpn.edit.genTlsKeyDone");
      } else if (tag === "crl-verify") {
        let caCertPem = config.inlineBlocks.ca?.trim() || "";
        let caKeyPem = sessionCaKeyPem.trim();
        if (!caCertPem || !caKeyPem) {
          const generated = await generateStandaloneCa({
            cn: "OpenVPN-CA",
            keyPreset: genKeyPreset,
          });
          caCertPem = generated.caCertPem;
          caKeyPem = generated.caKeyPem;
          sessionCaKeyPem = caKeyPem;
          if (!config.inlineBlocks.ca?.trim()) {
            config.caFile = "";
            config.inlineBlocks = { ...config.inlineBlocks, ca: caCertPem };
          }
        }
        const crlPem = await generateEmptyCrlPem({ caCertPem, caKeyPem });
        config.crlVerifyFile = "";
        config.inlineBlocks = { ...config.inlineBlocks, "crl-verify": crlPem };
        certGenNotice = t("ovpn.edit.genCrlDone");
      }
    } catch (e) {
      certGenError = e instanceof Error ? e.message : String(e);
    } finally {
      generatingTag = null;
    }
  }

  function sendServerToClientGen() {
    if (!onSendToClientGen) return;
    onSendToClientGen({
      serverConf: rawMode ? rawDraft : serializedConfig,
      caKeyPem: sessionCaKeyPem,
      version: detectedVersion,
      ccdClientNames: [],
    });
  }
</script>

<div class="edit-layout">
  <!-- Top Toolbar -->
  <div class="toolbar edit-toolbar">
    <input
      bind:this={fileInputEl}
      type="file"
      accept=".conf,.ovpn,.txt"
      class="hidden-file"
      onchange={handleFileUpload}
    />
    <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
      <Icon name="upload" size={13} />
      <span>{t("ovpn.importFile")}</span>
    </button>
    <button type="button" class="btn btn-sm" onclick={() => (showImportBox = !showImportBox)}>
      <Icon name="file-plus" size={13} />
      <span>{t("ovpn.edit.pasteImport")}</span>
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => loadFromText(createSampleServerConf(), "server.conf")}
    >
      <span>{t("ovpn.edit.sampleServer")}</span>
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => loadFromText(createSampleClientConf(), "client.conf")}
    >
      <span>{t("ovpn.edit.sampleClient")}</span>
    </button>

    <div class="toolbar-spacer"></div>

    <div class="segmented">
      <button
        type="button"
        class:active={config.role === "server"}
        onclick={() => (config.role = "server")}
      >
        Server
      </button>
      <button
        type="button"
        class:active={config.role === "client"}
        onclick={() => (config.role = "client")}
      >
        Client
      </button>
    </div>

    <button type="button" class="btn btn-sm" onclick={toggleRawMode}>
      <Icon name={rawMode ? "columns" : "code"} size={13} />
      <span>{rawMode ? t("ovpn.edit.visualMode") : t("ovpn.edit.rawMode")}</span>
    </button>

    {#if config.role === "server" && onSendToClientGen}
      <button type="button" class="btn btn-sm" onclick={sendServerToClientGen}>
        <Icon name="arrow-right" size={13} />
        <span>{t("ovpn.srv.goClientGen")}</span>
      </button>
    {/if}

    <button type="button" class="btn btn-sm" onclick={clearAll}>
      <Icon name="trash" size={13} />
      <span>{t("ovpn.clear")}</span>
    </button>
  </div>

  <!-- Optional Paste Import Box -->
  {#if showImportBox}
    <div class="section-card import-card">
      <div class="section-head">
        <span class="section-title">{t("ovpn.edit.importTitle")}</span>
      </div>
      <textarea
        class="textarea mono"
        rows="5"
        bind:value={importText}
        placeholder={t("ovpn.edit.importPlaceholder")}
      ></textarea>
      <div class="import-actions">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          onclick={handleApplyImport}
          disabled={!importText.trim()}
        >
          <Icon name="check" size={13} />
          <span>{t("ovpn.edit.applyImport")}</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={() => (showImportBox = false)}>
          <span>{t("ovpn.edit.startBlank")}</span>
        </button>
      </div>
    </div>
  {/if}

  {#if parseWarnings.length > 0}
    <div class="warn-box">
      {#each parseWarnings as w (w)}
        <div>{w}</div>
      {/each}
    </div>
  {/if}

  {#if rawMode}
    <!-- Raw Text Editor -->
    <div class="section-card">
      <div class="section-head">
        <span class="section-title mono">{filename}</span>
        <div class="head-actions">
          <CopyButton text={rawDraft} />
          <button type="button" class="btn btn-primary btn-sm" onclick={downloadCurrent}>
            <Icon name="download" size={13} />
            <span>{t("ovpn.download")}</span>
          </button>
        </div>
      </div>
      <textarea class="textarea mono raw-textarea" rows="24" bind:value={rawDraft}></textarea>
    </div>
  {:else}
    <!-- Visual Editor Cards -->
    <div class="cards-grid">
      <!-- 1. Basic & Network -->
      <div class="section-card">
        <div class="section-head">
          <span class="section-title">
            <Icon name="network" size={15} />
            {t("ovpn.edit.sec.basic")}
          </span>
        </div>

        <div class="form-grid-3">
          <label class="field">
            <span class="label">dev</span>
            <input class="input mono" type="text" bind:value={config.dev} placeholder="tun" />
          </label>
          <label class="field">
            <span class="label">proto</span>
            <input class="input mono" type="text" bind:value={config.proto} placeholder="udp" />
          </label>
          {#if config.role === "server"}
            <label class="field">
              <span class="label">port</span>
              <input class="input mono" type="text" bind:value={config.port} placeholder="1194" />
            </label>
          {:else}
            <label class="field">
              <span class="label">resolv-retry</span>
              <input
                class="input mono"
                type="text"
                bind:value={config.resolvRetry}
                placeholder="infinite"
              />
            </label>
          {/if}
        </div>

        {#if config.role === "server"}
          <div class="form-grid-3">
            <label class="field">
              <span class="label">server network</span>
              <input
                class="input mono"
                type="text"
                bind:value={config.serverNetwork}
                placeholder="10.8.0.0"
              />
            </label>
            <label class="field">
              <span class="label">server netmask</span>
              <input
                class="input mono"
                type="text"
                bind:value={config.serverNetmask}
                placeholder="255.255.255.0"
              />
            </label>
            <label class="field">
              <span class="label">topology</span>
              <select class="select mono" bind:value={config.topology}>
                <option value="">(default)</option>
                <option value="subnet">subnet</option>
                <option value="net30">net30</option>
                <option value="p2p">p2p</option>
              </select>
            </label>
            <label class="field">
              <span class="label">server-ipv6</span>
              <input
                class="input mono"
                type="text"
                bind:value={config.serverIpv6}
                placeholder="fd08:8::/64"
              />
            </label>
            <label class="field">
              <span class="label">client-config-dir</span>
              <input
                class="input mono"
                type="text"
                bind:value={config.clientConfigDir}
                placeholder="ccd"
              />
            </label>
            <label class="field">
              <span class="label">max-clients</span>
              <input class="input mono" type="text" bind:value={config.maxClients} />
            </label>
            <label class="field">
              <span class="label">local (bind IP)</span>
              <input class="input mono" type="text" bind:value={config.local} />
            </label>
            <label class="field span-2">
              <span class="label">ifconfig-pool-persist</span>
              <input
                class="input mono"
                type="text"
                bind:value={config.ifconfigPoolPersist}
                placeholder="ipp.txt"
              />
            </label>
          </div>
          <div class="checkbox-row">
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={config.clientToClient} />
              <span>client-to-client</span>
            </label>
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={config.duplicateCn} />
              <span>duplicate-cn</span>
            </label>
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={config.ccdExclusive} />
              <span>ccd-exclusive</span>
            </label>
          </div>
        {:else}
          <!-- Client remotes -->
          <div class="list-block">
            <div class="list-head">
              <span class="label">remote ({t("ovpn.edit.remotes")})</span>
              <button type="button" class="btn btn-sm" onclick={addRemote}>
                <Icon name="plus" size={12} />
                <span>{t("ovpn.add")}</span>
              </button>
            </div>
            {#each config.remotes as rem, idx (idx)}
              <div class="remote-row">
                <input
                  class="input mono"
                  type="text"
                  bind:value={rem.host}
                  placeholder="vpn.example.com"
                />
                <input class="input mono small-col" type="text" bind:value={rem.port} placeholder="1194" />
                <input class="input mono small-col" type="text" bind:value={rem.proto} placeholder="udp/tcp" />
                <button type="button" class="btn btn-sm btn-danger-ghost" onclick={() => removeRemote(idx)}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            {/each}
          </div>

          <div class="checkbox-row">
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={config.nobind} />
              <span>nobind</span>
            </label>
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={config.remoteRandom} />
              <span>remote-random</span>
            </label>
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={config.authUserPass} />
              <span>auth-user-pass</span>
            </label>
          </div>
          {#if config.authUserPass}
            <label class="field">
              <span class="label">auth-user-pass file ({t("ovpn.optional")})</span>
              <input class="input mono" type="text" bind:value={config.authUserPassFile} placeholder="pass.txt" />
            </label>
          {/if}
        {/if}
      </div>

      <!-- 2. Crypto & TLS -->
      <div class="section-card">
        <div class="section-head">
          <span class="section-title">
            <Icon name="shield" size={15} />
            {t("ovpn.edit.sec.crypto")}
          </span>
        </div>

        <div class="form-grid-2">
          <label class="field span-2">
            <span class="label">data-ciphers (2.5+)</span>
            <input
              class="input mono"
              type="text"
              bind:value={config.dataCiphers}
              placeholder="AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305"
            />
          </label>
          <label class="field">
            <span class="label">data-ciphers-fallback</span>
            <input class="input mono" type="text" bind:value={config.dataCiphersFallback} placeholder="AES-256-GCM" />
          </label>
          <label class="field">
            <span class="label">ncp-ciphers (2.4)</span>
            <input class="input mono" type="text" bind:value={config.ncpCiphers} />
          </label>
          <label class="field">
            <span class="label">cipher (legacy / 2.4)</span>
            <input class="input mono" type="text" bind:value={config.cipher} />
          </label>
          <label class="field">
            <span class="label">auth</span>
            <input class="input mono" type="text" bind:value={config.auth} placeholder="SHA256" />
          </label>
          <label class="field">
            <span class="label">tls-version-min</span>
            <input class="input mono" type="text" bind:value={config.tlsVersionMin} placeholder="1.2" />
          </label>
          <label class="field">
            <span class="label">remote-cert-tls</span>
            <select class="select mono" bind:value={config.remoteCertTls}>
              <option value="">(none)</option>
              <option value="server">server</option>
              <option value="client">client</option>
            </select>
          </label>
          <label class="field">
            <span class="label">key-direction</span>
            <select class="select mono" bind:value={config.keyDirection}>
              <option value="">(none)</option>
              <option value="0">0 (server)</option>
              <option value="1">1 (client)</option>
            </select>
          </label>
          <label class="field">
            <span class="label">ecdh-curve</span>
            <input class="input mono" type="text" bind:value={config.ecdhCurve} placeholder="prime256v1" />
          </label>
        </div>
      </div>

      <!-- 3. Routes & Push -->
      <div class="section-card">
        <div class="section-head">
          <span class="section-title">
            <Icon name="globe" size={15} />
            {t("ovpn.edit.sec.routes")}
          </span>
        </div>

        {#if config.role === "server"}
          <div class="list-block">
            <div class="list-head">
              <span class="label">push "..."</span>
              <div class="head-actions">
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => addPush("redirect-gateway def1 bypass-dhcp")}
                >
                  + redirect-gateway
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => addPush("dhcp-option DNS 1.1.1.1")}
                >
                  + DNS
                </button>
                <button type="button" class="btn btn-sm" onclick={() => addPush("")}>
                  <Icon name="plus" size={12} />
                </button>
              </div>
            </div>
            {#each config.pushes as _, idx (idx)}
              <div class="single-row">
                <input
                  class="input mono"
                  type="text"
                  bind:value={config.pushes[idx]}
                  placeholder="route 192.168.1.0 255.255.255.0"
                />
                <button type="button" class="btn btn-sm btn-danger-ghost" onclick={() => removePush(idx)}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            {/each}
          </div>
        {:else}
          <div class="form-grid-2">
            <label class="field">
              <span class="label">redirect-gateway</span>
              <input class="input mono" type="text" bind:value={config.redirectGateway} placeholder="def1" />
            </label>
            <div class="checkbox-row align-end">
              <label class="checkbox-label">
                <input type="checkbox" bind:checked={config.routeNopull} />
                <span>route-nopull</span>
              </label>
            </div>
          </div>
        {/if}

        <div class="list-block">
          <div class="list-head">
            <span class="label">route</span>
            <button type="button" class="btn btn-sm" onclick={addRoute}>
              <Icon name="plus" size={12} />
              <span>{t("ovpn.add")}</span>
            </button>
          </div>
          {#each config.routes as _, idx (idx)}
            <div class="single-row">
              <input
                class="input mono"
                type="text"
                bind:value={config.routes[idx]}
                placeholder="192.168.10.0 255.255.255.0"
              />
              <button type="button" class="btn btn-sm btn-danger-ghost" onclick={() => removeRoute(idx)}>
                <Icon name="x" size={13} />
              </button>
            </div>
          {/each}
        </div>
      </div>

      <!-- 4. Keepalive & Runtime -->
      <div class="section-card">
        <div class="section-head">
          <span class="section-title">
            <Icon name="settings" size={15} />
            {t("ovpn.edit.sec.runtime")}
          </span>
        </div>

        <div class="form-grid-3">
          <label class="field">
            <span class="label">keepalive</span>
            <input class="input mono" type="text" bind:value={config.keepalive} placeholder="10 120" />
          </label>
          <label class="field">
            <span class="label">tun-mtu</span>
            <input class="input mono" type="text" bind:value={config.tunMtu} />
          </label>
          <label class="field">
            <span class="label">mssfix</span>
            <input class="input mono" type="text" bind:value={config.mssfix} />
          </label>
          <label class="field">
            <span class="label">user</span>
            <input class="input mono" type="text" bind:value={config.user} placeholder="nobody" />
          </label>
          <label class="field">
            <span class="label">group</span>
            <input class="input mono" type="text" bind:value={config.group} placeholder="nogroup" />
          </label>
          <label class="field">
            <span class="label">verb</span>
            <input class="input mono" type="text" bind:value={config.verb} placeholder="3" />
          </label>
          <label class="field">
            <span class="label">allow-compression</span>
            <input class="input mono" type="text" bind:value={config.allowCompression} placeholder="no" />
          </label>
          <label class="field">
            <span class="label">explicit-exit-notify</span>
            <input class="input mono" type="text" bind:value={config.explicitExitNotify} placeholder="1" />
          </label>
          <label class="field">
            <span class="label">status</span>
            <input class="input mono" type="text" bind:value={config.status} placeholder="openvpn-status.log" />
          </label>
        </div>

        <div class="checkbox-row">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={config.persistKey} />
            <span>persist-key</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={config.persistTun} />
            <span>persist-tun</span>
          </label>
        </div>
      </div>
    </div>

    <!-- 5. Certificates & Inline Blocks -->
    <div class="section-card">
      <div class="section-head">
        <span class="section-title">
          <Icon name="certificate" size={15} />
          {t("ovpn.edit.sec.certs")}
        </span>
        <div class="head-actions">
          <select class="select mono mini-select" bind:value={genKeyPreset} aria-label={t("ovpn.pki.keyAlg")}>
            {#each KEY_PRESETS as kp (kp)}
              <option value={kp}>{kp}</option>
            {/each}
          </select>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            onclick={generateAllInlineCerts}
            disabled={generatingTag !== null}
          >
            <Icon name="sparkles" size={13} />
            <span>
              {generatingTag === "all" ? t("ovpn.pki.generating") : t("ovpn.edit.genAllCerts")}
            </span>
          </button>
        </div>
      </div>

      {#if certGenError}
        <p class="error-text">{certGenError}</p>
      {:else if certGenNotice}
        <p class="notice-text">
          <Icon name="check-circle" size={13} />
          <span>{certGenNotice}</span>
        </p>
      {/if}

      <div class="certs-grid">
        {#each PRIMARY_BLOCKS as blk (blk.tag)}
          {@const inlineVal = config.inlineBlocks[blk.tag] ?? ""}
          {@const hasInline = Boolean(inlineVal.trim())}
          {@const fileVal = config[blk.fileKey]}
          {@const isOpen = Boolean(expandedInline[blk.tag])}
          {@const certInfo = blk.tag === "ca" ? caSummary : blk.tag === "cert" ? certSummary : null}
          <div class="cert-block-card">
            <div class="cert-block-head">
              <div class="cert-block-title">
                <span class="mono">{blk.label}</span>
                {#if hasInline}
                  <span class="meta-badge badge-inline">{t("ovpn.edit.inline")}</span>
                {:else if fileVal}
                  <span class="meta-badge">{t("ovpn.edit.externalFile")}: {fileVal}</span>
                {:else}
                  <span class="meta-badge">{t("ovpn.edit.notSet")}</span>
                {/if}
              </div>
              <div class="head-actions">
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => generateInlineBlock(blk.tag)}
                  disabled={generatingTag !== null}
                >
                  <Icon name={hasInline ? "refresh" : "sparkles"} size={12} />
                  <span>
                    {generatingTag === blk.tag
                      ? "..."
                      : hasInline
                        ? t("ovpn.edit.regenInline")
                        : t("ovpn.edit.genInline")}
                  </span>
                </button>
                <label class="btn btn-sm file-btn">
                  <Icon name="upload" size={12} />
                  <span>PEM</span>
                  <input
                    type="file"
                    accept=".pem,.crt,.cer,.key,.txt"
                    class="hidden-file"
                    onchange={(e) => uploadInlinePem(blk.tag, e)}
                  />
                </label>
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() =>
                    (expandedInline = { ...expandedInline, [blk.tag]: !expandedInline[blk.tag] })}
                >
                  <Icon name={isOpen ? "chevron-down" : "chevron-right"} size={13} />
                  <span>{isOpen ? t("ovpn.collapse") : t("ovpn.edit.editInline")}</span>
                </button>
                {#if hasInline}
                  <button
                    type="button"
                    class="btn btn-sm btn-danger-ghost"
                    onclick={() => clearInlineBlock(blk.tag)}
                    title={t("ovpn.remove")}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                {/if}
              </div>
            </div>

            {#if certInfo}
              <div class="cert-meta-line mono">
                CN={certInfo.cn} · {certInfo.algorithm} · {t("ovpn.edit.expires")}: {certInfo.notAfter}
              </div>
            {/if}

            {#if !hasInline}
              <input
                class="input mono"
                type="text"
                bind:value={config[blk.fileKey]}
                placeholder={blk.tag === "dh" ? "none / dh.pem" : `${blk.tag}.pem (${t("ovpn.edit.fileRefHint")})`}
              />
            {/if}

            {#if isOpen}
              <textarea
                class="textarea mono inline-pem-area"
                rows="6"
                value={inlineVal}
                oninput={(e) => {
                  const v = e.currentTarget.value;
                  config.inlineBlocks = { ...config.inlineBlocks, [blk.tag]: v };
                }}
                placeholder={`<${blk.tag}> PEM content...`}
              ></textarea>
            {/if}
          </div>
        {/each}
      </div>
    </div>

    <!-- 6. Extra / Custom Directives -->
    <div class="section-card">
      <div class="section-head">
        <span class="section-title">
          <Icon name="code" size={15} />
          {t("ovpn.edit.sec.extra")}
        </span>
        <button type="button" class="btn btn-sm" onclick={addExtra}>
          <Icon name="plus" size={12} />
          <span>{t("ovpn.add")}</span>
        </button>
      </div>
      {#if config.extra.length === 0}
        <p class="hint-text">{t("ovpn.edit.noExtra")}</p>
      {:else}
        <div class="extra-list">
          {#each config.extra as item, idx (idx)}
            <div class="extra-row">
              <input class="input mono" type="text" bind:value={item.key} placeholder="directive" />
              <input class="input mono" type="text" bind:value={item.value} placeholder="arguments" />
              <button type="button" class="btn btn-sm btn-danger-ghost" onclick={() => removeExtra(idx)}>
                <Icon name="x" size={13} />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <!-- 7. Live Serialized Preview -->
    <div class="file-preview-card">
      <div class="file-preview-bar">
        <div class="file-meta">
          <input class="input mono filename-input" type="text" bind:value={filename} />
          <span class="meta-badge">{config.role === "server" ? "Server" : "Client"}</span>
        </div>
        <div class="file-actions">
          <CopyButton text={serializedConfig} />
          <button type="button" class="btn btn-primary btn-sm" onclick={downloadCurrent}>
            <Icon name="download" size={13} />
            <span>{t("ovpn.download")}</span>
          </button>
        </div>
      </div>
      <pre class="conf-pre mono">{serializedConfig}</pre>
    </div>
  {/if}
</div>

<style>
  .edit-layout {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .edit-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .toolbar-spacer {
    flex: 1;
  }

  .hidden-file {
    display: none;
  }

  .cards-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  @media (max-width: 960px) {
    .cards-grid {
      grid-template-columns: 1fr;
    }
  }

  .section-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .section-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
  }

  .head-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .import-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .warn-box {
    padding: 10px 12px;
    border: 1px solid var(--warning, #d97706);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--warning, #d97706) 10%, transparent);
    font-size: 12px;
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

  @media (max-width: 600px) {
    .form-grid-2,
    .form-grid-3 {
      grid-template-columns: 1fr;
    }
    .span-2 {
      grid-column: span 1;
    }
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .checkbox-row {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }

  .align-end {
    align-items: flex-end;
    padding-bottom: 6px;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .list-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .list-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .remote-row {
    display: grid;
    grid-template-columns: 1fr 84px 84px auto;
    gap: 6px;
    align-items: center;
  }

  .single-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 6px;
    align-items: center;
  }

  .extra-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .extra-row {
    display: grid;
    grid-template-columns: minmax(120px, 1fr) 2fr auto;
    gap: 6px;
    align-items: center;
  }

  .btn-danger-ghost {
    color: var(--danger);
  }

  .certs-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  @media (max-width: 820px) {
    .certs-grid {
      grid-template-columns: 1fr;
    }
  }

  .cert-block-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .cert-block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .cert-block-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 12px;
    font-weight: 600;
  }

  .cert-meta-line {
    font-size: 11px;
    color: var(--text-muted);
    word-break: break-all;
  }

  .file-btn {
    cursor: pointer;
  }

  .inline-pem-area {
    font-size: 11.5px;
    line-height: 1.45;
  }

  .meta-badge {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
  }

  .badge-inline {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .hint-text {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .notice-text {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--success, #16a34a);
  }

  .error-text {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }

  .mini-select {
    padding: 4px 8px;
    font-size: 12px;
    height: 30px;
  }

  .raw-textarea {
    font-size: 12.5px;
    line-height: 1.55;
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

  .filename-input {
    width: 180px;
    padding: 4px 8px;
    font-size: 12.5px;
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
    line-height: 1.55;
    font-size: 12.5px;
    color: var(--text);
    max-height: 480px;
  }
</style>

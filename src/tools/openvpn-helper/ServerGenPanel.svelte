<script lang="ts">
  import { onMount } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadBytes } from "../cryptography/bytes";
  import { buildZipArchive } from "../wireguard-helper/wg-config";
  import {
    createCcdId,
    createDefaultServerOptions,
    generateServerBundle,
    suggestNextCcdIp,
    VERSION_DEFAULTS,
    type CcdClientEntry,
    type GeneratedFileItem,
    type OpenVpnVersion,
    type OvpnDev,
    type OvpnDhMode,
    type OvpnProto,
    type OvpnRedirectMode,
    type OvpnTlsAuthMode,
    type OvpnTopology,
    type ServerGenOptions,
  } from "./ovpn-config";
  import {
    generateOpenVpnPki,
    generateOpenVpnStaticKey,
    type OpenVpnPkiBundle,
    type OvpnKeyPreset,
  } from "./ovpn-crypto";

  interface Props {
    onOpenInEditor?: (content: string, filename: string) => void;
    onSendToClientGen?: (payload: {
      serverConf: string;
      caKeyPem: string;
      version: OpenVpnVersion;
      ccdClientNames: string[];
    }) => void;
  }

  let { onOpenInEditor, onSendToClientGen }: Props = $props();

  const VERSIONS: readonly OpenVpnVersion[] = ["2.7", "2.6", "2.5", "2.4"];
  const KEY_PRESETS: readonly OvpnKeyPreset[] = ["EC-P256", "EC-P384", "RSA-2048", "RSA-4096"];
  const PROTOS: readonly OvpnProto[] = ["udp", "tcp", "udp4", "tcp4", "udp6", "tcp6"];
  const DEVS: readonly OvpnDev[] = ["tun", "tap"];
  const TOPOLOGIES: readonly OvpnTopology[] = ["subnet", "net30", "p2p"];

  let opts = $state<ServerGenOptions>(createDefaultServerOptions());

  // PKI settings
  let keyPreset = $state<OvpnKeyPreset>("EC-P256");
  let caCn = $state("OpenVPN-CA");
  let serverCn = $state("openvpn-server");
  let validityDays = $state(3650);
  let pki = $state<OpenVpnPkiBundle | null>(null);
  let pkiGenerating = $state(false);
  let pkiError = $state("");
  let showCaKey = $state(false);

  // Output preview tab
  let selectedPath = $state("server.conf");

  async function rebuildPki() {
    pkiGenerating = true;
    pkiError = "";
    try {
      pki = await generateOpenVpnPki({
        caCn,
        serverCn,
        keyPreset,
        validityDays,
      });
      // For RSA on 2.4, suggest FFDHE2048 DH parameters automatically
      if (keyPreset.startsWith("RSA") && opts.version === "2.4" && opts.dhMode === "none") {
        opts.dhMode = "inline-ffdhe2048";
      }
    } catch (e) {
      pkiError = e instanceof Error ? e.message : String(e);
    } finally {
      pkiGenerating = false;
    }
  }

  function regenTlsKeyOnly() {
    if (!pki) return;
    pki = { ...pki, tlsStaticKey: generateOpenVpnStaticKey() };
  }

  onMount(() => {
    void rebuildPki();
  });

  function selectVersion(ver: OpenVpnVersion) {
    opts.version = ver;
    opts.dataCiphers = VERSION_DEFAULTS[ver].dataCiphers;
    if (ver === "2.4" && keyPreset.startsWith("RSA") && opts.dhMode === "none") {
      opts.dhMode = "inline-ffdhe2048";
    }
  }

  function addCcdClient() {
    const idx = opts.ccdClients.length + 1;
    const suggestedIp = suggestNextCcdIp(opts.subnetV4, opts.ccdClients);
    const entry: CcdClientEntry = {
      id: createCcdId(),
      commonName: `client-${idx}`,
      staticIp: suggestedIp,
      staticIpv6: "",
      iroutes: "",
      pushRoutes: "",
      disabled: false,
      extraLines: "",
    };
    opts.ccdClients = [...opts.ccdClients, entry];
  }

  function removeCcdClient(id: string) {
    opts.ccdClients = opts.ccdClients.filter((c) => c.id !== id);
  }

  const bundle = $derived.by(() => generateServerBundle(opts, pki));

  const activeFile = $derived.by<GeneratedFileItem | null>(() => {
    const found = bundle.allFiles.find((f) => f.path === selectedPath);
    return found ?? bundle.allFiles[0] ?? null;
  });

  function downloadFile(file: GeneratedFileItem) {
    const bytes = new TextEncoder().encode(file.content);
    const name = file.path.includes("/") ? file.path.split("/").pop() || "config" : file.path;
    downloadBytes(bytes, name, "text/plain;charset=utf-8");
  }

  function downloadZipBundle() {
    const zipBytes = buildZipArchive(
      bundle.allFiles.map((f) => ({ filename: f.path, content: f.content })),
    );
    downloadBytes(zipBytes, "openvpn-server-bundle.zip", "application/zip");
  }

  function downloadCaKey() {
    if (!pki) return;
    const bytes = new TextEncoder().encode(pki.caKeyPem + "\n");
    downloadBytes(bytes, "ca.key", "application/x-pem-file");
  }

  function sendToClientGenerator() {
    if (!onSendToClientGen || !pki) return;
    const ccdClientNames = opts.ccdClients
      .map((c) => c.commonName.trim())
      .filter(Boolean);
    onSendToClientGen({
      serverConf: bundle.serverConf,
      caKeyPem: pki.caKeyPem,
      version: opts.version,
      ccdClientNames,
    });
  }
</script>

<div class="gen-layout">
  <!-- Top Version & Quick Bar -->
  <div class="toolbar gen-toolbar">
    <div class="version-group">
      <span class="mini-label">{t("ovpn.version.label")}</span>
      <div class="segmented">
        {#each VERSIONS as ver (ver)}
          <button
            type="button"
            class:active={opts.version === ver}
            onclick={() => selectVersion(ver)}
          >
            OpenVPN {ver}
          </button>
        {/each}
      </div>
    </div>

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-sm" onclick={rebuildPki} disabled={pkiGenerating}>
      <Icon name="refresh" size={13} />
      <span>{pkiGenerating ? t("ovpn.pki.generating") : t("ovpn.pki.regenerate")}</span>
    </button>
  </div>

  <p class="version-hint">
    <Icon name="info" size={14} />
    <span>{t(`ovpn.version.hint.${opts.version}`)}</span>
  </p>

  <!-- Config Cards Grid -->
  <div class="cards-grid">
    <!-- 1. Network & Protocol -->
    <div class="section-card">
      <div class="section-head">
        <span class="section-title">
          <Icon name="network" size={15} />
          {t("ovpn.srv.section.network")}
        </span>
      </div>
      <div class="form-grid-3">
        <label class="field">
          <span class="label">{t("ovpn.field.proto")}</span>
          <select class="select mono" bind:value={opts.proto}>
            {#each PROTOS as p (p)}
              <option value={p}>{p}</option>
            {/each}
          </select>
        </label>
        <label class="field">
          <span class="label">{t("ovpn.field.port")}</span>
          <input class="input mono" type="text" bind:value={opts.port} placeholder="1194" />
        </label>
        <label class="field">
          <span class="label">{t("ovpn.field.dev")}</span>
          <select class="select mono" bind:value={opts.dev}>
            {#each DEVS as d (d)}
              <option value={d}>{d}</option>
            {/each}
          </select>
        </label>
        <label class="field span-2">
          <span class="label">{t("ovpn.field.subnetV4")}</span>
          <input class="input mono" type="text" bind:value={opts.subnetV4} placeholder="10.8.0.0/24" />
        </label>
        <label class="field">
          <span class="label">{t("ovpn.field.topology")}</span>
          <select class="select mono" bind:value={opts.topology}>
            {#each TOPOLOGIES as topo (topo)}
              <option value={topo}>{topo}</option>
            {/each}
          </select>
        </label>
      </div>

      <div class="checkbox-row">
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={opts.enableIpv6} />
          <span>{t("ovpn.field.enableIpv6")}</span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={opts.clientToClient} />
          <span>client-to-client</span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={opts.duplicateCn} />
          <span>duplicate-cn</span>
        </label>
      </div>

      {#if opts.enableIpv6}
        <label class="field">
          <span class="label">{t("ovpn.field.subnetV6")}</span>
          <input class="input mono" type="text" bind:value={opts.subnetV6} placeholder="fd08:8::/64" />
        </label>
      {/if}

      <div class="form-grid-3">
        <label class="field">
          <span class="label">keepalive</span>
          <div class="inline-pair">
            <input class="input mono" type="text" bind:value={opts.keepaliveInterval} placeholder="10" />
            <input class="input mono" type="text" bind:value={opts.keepaliveTimeout} placeholder="120" />
          </div>
        </label>
        <label class="field">
          <span class="label">max-clients</span>
          <input class="input mono" type="text" bind:value={opts.maxClients} placeholder={t("ovpn.optional")} />
        </label>
        <label class="field">
          <span class="label">tun-mtu / mssfix</span>
          <div class="inline-pair">
            <input class="input mono" type="text" bind:value={opts.tunMtu} placeholder="MTU" />
            <input class="input mono" type="text" bind:value={opts.mssfix} placeholder="mssfix" />
          </div>
        </label>
      </div>
    </div>

    <!-- 2. Crypto, TLS & Push Routes -->
    <div class="section-card">
      <div class="section-head">
        <span class="section-title">
          <Icon name="shield" size={15} />
          {t("ovpn.srv.section.cryptoAndPush")}
        </span>
      </div>

      <div class="form-grid-2">
        <label class="field">
          <span class="label">{t("ovpn.field.tlsMode")}</span>
          <select class="select mono" bind:value={opts.tlsMode}>
            <option value="tls-crypt">tls-crypt ({t("ovpn.recommended")})</option>
            <option value="tls-auth">tls-auth (key-direction 0)</option>
            <option value="none">{t("ovpn.none")}</option>
          </select>
        </label>
        <label class="field">
          <span class="label">{t("ovpn.field.dhMode")}</span>
          <select class="select mono" bind:value={opts.dhMode}>
            <option value="none">dh none (ECDH)</option>
            <option value="inline-ffdhe2048">{t("ovpn.dh.ffdhe2048")}</option>
          </select>
        </label>
        <label class="field span-2">
          <span class="label">{opts.version === "2.4" ? "ncp-ciphers" : "data-ciphers"}</span>
          <input class="input mono" type="text" bind:value={opts.dataCiphers} />
        </label>
        <label class="field">
          <span class="label">auth</span>
          <select class="select mono" bind:value={opts.authDigest}>
            <option value="SHA256">SHA256</option>
            <option value="SHA384">SHA384</option>
            <option value="SHA512">SHA512</option>
          </select>
        </label>
        <label class="field">
          <span class="label">tls-version-min</span>
          <select class="select mono" bind:value={opts.tlsVersionMin}>
            <option value="1.2">1.2</option>
            {#if VERSION_DEFAULTS[opts.version].supportsTls13}
              <option value="1.3">1.3</option>
            {/if}
          </select>
        </label>
      </div>

      <div class="form-grid-2">
        <label class="field">
          <span class="label">{t("ovpn.field.redirectMode")}</span>
          <select class="select" bind:value={opts.redirectMode}>
            <option value="def1">{t("ovpn.redirect.def1")}</option>
            <option value="all">{t("ovpn.redirect.all")}</option>
            <option value="none">{t("ovpn.redirect.none")}</option>
          </select>
        </label>
        <label class="field">
          <span class="label">{t("ovpn.field.pushDns")}</span>
          <input class="input mono" type="text" bind:value={opts.pushDns} placeholder="1.1.1.1, 8.8.8.8" />
        </label>
        <label class="field span-2">
          <span class="label">{t("ovpn.field.pushRoutes")}</span>
          <input
            class="input mono"
            type="text"
            bind:value={opts.pushRoutes}
            placeholder="192.168.1.0/24, 10.20.0.0/16"
          />
        </label>
      </div>

      <div class="checkbox-row">
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={opts.remoteCertTlsClient} />
          <span>remote-cert-tls client</span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={opts.persistKey} />
          <span>persist-key</span>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={opts.persistTun} />
          <span>persist-tun</span>
        </label>
        {#if opts.proto.startsWith("udp")}
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={opts.explicitExitNotify} />
            <span>explicit-exit-notify</span>
          </label>
        {/if}
      </div>
    </div>
  </div>

  <!-- 3. Inline PKI Certificate Card -->
  <div class="section-card">
    <div class="section-head">
      <span class="section-title">
        <Icon name="certificate" size={15} />
        {t("ovpn.pki.title")}
      </span>
      <div class="head-actions">
        {#if pki}
          <button type="button" class="btn btn-sm" onclick={regenTlsKeyOnly}>
            <Icon name="key" size={13} />
            <span>{t("ovpn.pki.regenTlsKey")}</span>
          </button>
          <button type="button" class="btn btn-sm" onclick={() => (showCaKey = !showCaKey)}>
            <Icon name={showCaKey ? "eye-off" : "eye"} size={13} />
            <span>{showCaKey ? t("ovpn.pki.hideCaKey") : t("ovpn.pki.showCaKey")}</span>
          </button>
          <button type="button" class="btn btn-sm" onclick={downloadCaKey}>
            <Icon name="download" size={13} />
            <span>{t("ovpn.pki.downloadCaKey")}</span>
          </button>
        {/if}
      </div>
    </div>

    <div class="form-grid-4">
      <label class="field">
        <span class="label">{t("ovpn.pki.keyAlg")}</span>
        <select class="select mono" bind:value={keyPreset} onchange={rebuildPki}>
          {#each KEY_PRESETS as kp (kp)}
            <option value={kp}>{kp}</option>
          {/each}
        </select>
      </label>
      <label class="field">
        <span class="label">{t("ovpn.pki.caCn")}</span>
        <input class="input mono" type="text" bind:value={caCn} />
      </label>
      <label class="field">
        <span class="label">{t("ovpn.pki.serverCn")}</span>
        <input class="input mono" type="text" bind:value={serverCn} />
      </label>
      <label class="field">
        <span class="label">{t("ovpn.pki.validityDays")}</span>
        <input class="input mono" type="number" min="1" max="36500" bind:value={validityDays} />
      </label>
    </div>

    {#if pkiError}
      <p class="error-text">{pkiError}</p>
    {:else if pki}
      <p class="hint-text">
        <Icon name="check-circle" size={13} />
        <span>{t("ovpn.pki.readyHint")}</span>
      </p>
    {/if}

    {#if showCaKey && pki}
      <div class="ca-key-box">
        <div class="ca-key-bar">
          <span class="mono">{t("ovpn.pki.caKeyLabel")}</span>
          <CopyButton text={pki.caKeyPem} />
        </div>
        <pre class="conf-pre small-pre">{pki.caKeyPem}</pre>
      </div>
    {/if}
  </div>

  <!-- 4. CCD (client-config-dir) Client Configuration -->
  <div class="section-card">
    <div class="section-head">
      <span class="section-title">
        <Icon name="folder" size={15} />
        {t("ovpn.ccd.title")}
        {#if bundle.hasCcd}
          <span class="badge-pill">{bundle.ccdFiles.length}</span>
        {/if}
      </span>
      <div class="head-actions">
        <button type="button" class="btn btn-sm" onclick={addCcdClient}>
          <Icon name="plus" size={13} />
          <span>{t("ovpn.ccd.addClient")}</span>
        </button>
      </div>
    </div>

    <p class="hint-text">{t("ovpn.ccd.desc")}</p>

    {#if opts.ccdClients.length > 0}
      <div class="ccd-dir-row">
        <label class="field inline-field">
          <span class="label">client-config-dir</span>
          <input class="input mono" type="text" bind:value={opts.ccdDir} placeholder="ccd" />
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={opts.ccdExclusive} />
          <span>ccd-exclusive ({t("ovpn.ccd.exclusiveHint")})</span>
        </label>
      </div>

      <div class="ccd-list">
        {#each opts.ccdClients as client, idx (client.id)}
          <div class="ccd-item">
            <div class="ccd-item-head">
              <span class="mono ccd-idx">#{idx + 1} · {opts.ccdDir || "ccd"}/{client.commonName.trim() || "client"}</span>
              <div class="ccd-item-actions">
                <label class="checkbox-label">
                  <input type="checkbox" bind:checked={client.disabled} />
                  <span>disable</span>
                </label>
                <button
                  type="button"
                  class="btn btn-sm btn-danger-ghost"
                  onclick={() => removeCcdClient(client.id)}
                  title={t("ovpn.remove")}
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
            </div>
            <div class="form-grid-3">
              <label class="field">
                <span class="label">{t("ovpn.ccd.cn")}</span>
                <input
                  class="input mono"
                  type="text"
                  bind:value={client.commonName}
                  placeholder="alice"
                />
              </label>
              <label class="field">
                <span class="label">{t("ovpn.ccd.staticIp")}</span>
                <input
                  class="input mono"
                  type="text"
                  bind:value={client.staticIp}
                  placeholder="10.8.0.10"
                />
              </label>
              <label class="field">
                <span class="label">{t("ovpn.ccd.iroutes")}</span>
                <input
                  class="input mono"
                  type="text"
                  bind:value={client.iroutes}
                  placeholder="192.168.10.0/24"
                />
              </label>
              {#if opts.enableIpv6}
                <label class="field">
                  <span class="label">ifconfig-ipv6-push</span>
                  <input
                    class="input mono"
                    type="text"
                    bind:value={client.staticIpv6}
                    placeholder="fd08:8::10/64"
                  />
                </label>
              {/if}
              <label class="field">
                <span class="label">{t("ovpn.ccd.pushRoutes")}</span>
                <input
                  class="input mono"
                  type="text"
                  bind:value={client.pushRoutes}
                  placeholder="10.99.0.0/24"
                />
              </label>
              <label class="field">
                <span class="label">{t("ovpn.ccd.extraLines")}</span>
                <input
                  class="input mono"
                  type="text"
                  bind:value={client.extraLines}
                  placeholder='push "dhcp-option DNS 10.8.0.1"'
                />
              </label>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>

  <!-- 5. Output Preview & Download -->
  <div class="output-section">
    <div class="output-head">
      <div class="file-tabs">
        {#each bundle.allFiles as file (file.path)}
          <button
            type="button"
            class="file-tab mono"
            class:active={activeFile?.path === file.path}
            onclick={() => (selectedPath = file.path)}
          >
            <Icon name={file.kind === "server" ? "file-text" : "file"} size={13} />
            <span>{file.label}</span>
          </button>
        {/each}
      </div>

      <div class="output-primary-actions">
        {#if onSendToClientGen && pki}
          <button type="button" class="btn btn-sm" onclick={sendToClientGenerator}>
            <Icon name="arrow-right" size={13} />
            <span>{t("ovpn.srv.goClientGen")}</span>
          </button>
        {/if}
        {#if bundle.hasCcd}
          <button type="button" class="btn btn-primary btn-sm" onclick={downloadZipBundle}>
            <Icon name="archive" size={14} />
            <span>{t("ovpn.srv.downloadZip")}</span>
          </button>
        {:else if activeFile}
          <button type="button" class="btn btn-primary btn-sm" onclick={() => downloadFile(activeFile)}>
            <Icon name="download" size={14} />
            <span>{t("ovpn.srv.downloadSingle")}</span>
          </button>
        {/if}
      </div>
    </div>

    {#if activeFile}
      <div class="file-preview-card">
        <div class="file-preview-bar">
          <div class="file-meta">
            <span class="mono file-name">{activeFile.path}</span>
            <span class="meta-badge">OpenVPN {opts.version}</span>
            {#if activeFile.kind === "server"}
              <span class="meta-badge">
                {bundle.hasCcd ? t("ovpn.srv.modeWithCcd") : t("ovpn.srv.modeSingleInline")}
              </span>
            {/if}
          </div>
          <div class="file-actions">
            <CopyButton text={activeFile.content} />
            <button type="button" class="btn btn-sm" onclick={() => downloadFile(activeFile)}>
              <Icon name="download" size={13} />
              <span>{t("ovpn.download")}</span>
            </button>
            {#if activeFile.kind === "server" && onOpenInEditor}
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => onOpenInEditor(activeFile.content, "server.conf")}
              >
                <Icon name="pencil" size={13} />
                <span>{t("ovpn.openInEditor")}</span>
              </button>
            {/if}
          </div>
        </div>
        <pre class="conf-pre mono">{activeFile.content}</pre>
      </div>
    {/if}
  </div>
</div>

<style>
  .gen-layout {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .gen-toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .version-group {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .mini-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .toolbar-spacer {
    flex: 1;
  }

  .version-hint {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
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

  .badge-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 11px;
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

  .form-grid-4 {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }

  .span-2 {
    grid-column: span 2;
  }

  @media (max-width: 820px) {
    .form-grid-3,
    .form-grid-4 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 560px) {
    .form-grid-2,
    .form-grid-3,
    .form-grid-4 {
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

  .inline-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .checkbox-row {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .hint-text {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .error-text {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }

  .ca-key-box {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }

  .ca-key-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
  }

  .ccd-dir-row {
    display: flex;
    align-items: flex-end;
    gap: 14px;
    flex-wrap: wrap;
  }

  .inline-field {
    min-width: 180px;
  }

  .ccd-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ccd-item {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .ccd-item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .ccd-idx {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
  }

  .ccd-item-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .btn-danger-ghost {
    color: var(--danger);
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
    cursor: pointer;
  }

  .file-tab:hover {
    background: var(--bg-subtle);
  }

  .file-tab.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--text);
  }

  .output-primary-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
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

  .file-name {
    font-size: 13px;
    font-weight: 600;
  }

  .meta-badge {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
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
    max-height: 520px;
  }

  .small-pre {
    max-height: 200px;
    font-size: 11.5px;
  }
</style>

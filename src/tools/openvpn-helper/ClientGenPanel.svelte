<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadBytes } from "../cryptography/bytes";
  import {
    createSampleServerConf,
    generateClientFromServer,
    parseOvpnConfig,
    sanitizeCnFilename,
    type OpenVpnVersion,
  } from "./ovpn-config";
  import { generateOpenVpnClientCert, type OvpnKeyPreset } from "./ovpn-crypto";

  interface Props {
    incomingServerConf?: string;
    incomingCaKeyPem?: string;
    incomingVersion?: OpenVpnVersion;
    incomingCcdClients?: string[];
    onOpenInEditor?: (content: string, filename: string) => void;
  }

  let {
    incomingServerConf = $bindable(""),
    incomingCaKeyPem = $bindable(""),
    incomingVersion = $bindable<OpenVpnVersion>("2.6"),
    incomingCcdClients = $bindable<string[]>([]),
    onOpenInEditor,
  }: Props = $props();

  const VERSIONS: readonly OpenVpnVersion[] = ["2.7", "2.6", "2.5", "2.4"];
  const KEY_PRESETS: readonly OvpnKeyPreset[] = ["EC-P256", "EC-P384", "RSA-2048", "RSA-4096"];

  let serverConfText = $state("");
  let caKeyPem = $state("");
  let caKeyPassword = $state("");
  let ccdClientSuggestions = $state<string[]>([]);

  let remoteHost = $state("vpn.example.com");
  let remotePort = $state("1194");
  let version = $state<OpenVpnVersion>("2.6");
  let clientName = $state("client1");
  let fileExt = $state<".ovpn" | ".conf">(".conf");

  let certMode = $state<"auto-sign" | "manual-inline" | "external-placeholder">("external-placeholder");
  let clientKeyPreset = $state<OvpnKeyPreset>("EC-P256");
  let clientValidityDays = $state(1825);
  let signedCertPem = $state("");
  let signedKeyPem = $state("");
  let signing = $state(false);
  let signError = $state("");

  let manualCertPem = $state("");
  let manualKeyPem = $state("");

  let nobind = $state(true);
  let persistKey = $state(true);
  let persistTun = $state(true);
  let remoteCertTlsServer = $state(true);
  let resolvRetry = $state("infinite");
  let redirectGateway = $state<"" | "def1" | "all">("");
  let authUserPass = $state(false);
  let verb = $state("3");
  let extraDirectives = $state("");

  let serverFileInput = $state<HTMLInputElement | null>(null);
  let caKeyFileInput = $state<HTMLInputElement | null>(null);

  const parsedServer = $derived.by(() => {
    if (!serverConfText.trim()) return null;
    return parseOvpnConfig(serverConfText);
  });

  // Sync incoming payload from ServerGenPanel / EditPanel
  $effect(() => {
    if (incomingServerConf) {
      serverConfText = incomingServerConf;
      const parsed = parseOvpnConfig(incomingServerConf);
      remotePort = parsed.config.port || "1194";
      version = incomingVersion || parsed.detectedVersion;
      if (incomingCaKeyPem) {
        caKeyPem = incomingCaKeyPem;
        certMode = "auto-sign";
      } else {
        certMode = parsed.config.inlineBlocks.ca ? "manual-inline" : "external-placeholder";
      }
      if (incomingCcdClients.length > 0) {
        ccdClientSuggestions = [...incomingCcdClients];
        clientName = incomingCcdClients[0];
      }
      signedCertPem = "";
      signedKeyPem = "";
      signError = "";

      // Consume incoming trigger
      incomingServerConf = "";
      incomingCaKeyPem = "";
      incomingCcdClients = [];

      if (certMode === "auto-sign" && parsed.config.inlineBlocks.ca && caKeyPem.trim()) {
        void handleSignClientCert();
      }
    }
  });

  function applyServerText(text: string) {
    serverConfText = text;
    const parsed = parseOvpnConfig(text);
    if (parsed.config.port) remotePort = parsed.config.port;
    version = parsed.detectedVersion;
    signedCertPem = "";
    signedKeyPem = "";
    signError = "";
  }

  async function handleServerFileUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      applyServerText(await f.text());
    }
    input.value = "";
  }

  async function handleCaKeyUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      caKeyPem = await f.text();
    }
    input.value = "";
  }

  async function handleSignClientCert() {
    signError = "";
    const caCertPem = parsedServer?.config.inlineBlocks.ca?.trim();
    if (!caCertPem) {
      signError = t("ovpn.cli.errNoInlineCa");
      return;
    }
    if (!caKeyPem.trim()) {
      signError = t("ovpn.cli.errNoCaKey");
      return;
    }
    signing = true;
    try {
      const res = await generateOpenVpnClientCert({
        clientCn: clientName.trim() || "client1",
        caCertPem,
        caKeyPem,
        caKeyPassword: caKeyPassword || undefined,
        keyPreset: clientKeyPreset,
        validityDays: clientValidityDays,
      });
      signedCertPem = res.clientCertPem;
      signedKeyPem = res.clientKeyPem;
    } catch (e) {
      signError = e instanceof Error ? e.message : String(e);
    } finally {
      signing = false;
    }
  }

  function pickCcdClient(cn: string) {
    clientName = cn;
    if (certMode === "auto-sign" && parsedServer?.config.inlineBlocks.ca && caKeyPem.trim()) {
      void handleSignClientCert();
    }
  }

  const clientOutput = $derived.by(() => {
    if (!parsedServer) return "";
    return generateClientFromServer(parsedServer.config, {
      remoteHost,
      remotePort,
      version,
      clientName,
      certMode,
      manualCertPem,
      manualKeyPem,
      signedCertPem,
      signedKeyPem,
      nobind,
      persistKey,
      persistTun,
      remoteCertTlsServer,
      resolvRetry,
      redirectGateway,
      authUserPass,
      verb,
      extraDirectives,
    });
  });

  const outputFilename = $derived.by(() => {
    const base = sanitizeCnFilename(clientName || "client");
    return `${base}${fileExt}`;
  });

  function downloadClientConf() {
    if (!clientOutput) return;
    const bytes = new TextEncoder().encode(clientOutput);
    downloadBytes(bytes, outputFilename, "text/plain;charset=utf-8");
  }
</script>

<div class="cli-layout">
  <!-- 1. Source server.conf input -->
  <div class="section-card">
    <div class="section-head">
      <span class="section-title">
        <Icon name="file-text" size={15} />
        {t("ovpn.cli.sourceTitle")}
      </span>
      <div class="head-actions">
        <input
          bind:this={serverFileInput}
          type="file"
          accept=".conf,.ovpn,.txt"
          class="hidden-file"
          onchange={handleServerFileUpload}
        />
        <button type="button" class="btn btn-sm" onclick={() => serverFileInput?.click()}>
          <Icon name="upload" size={13} />
          <span>{t("ovpn.importFile")}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => applyServerText(createSampleServerConf())}
        >
          <Icon name="sparkles" size={13} />
          <span>{t("ovpn.loadSample")}</span>
        </button>
        {#if serverConfText}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => {
              serverConfText = "";
              signedCertPem = "";
              signedKeyPem = "";
            }}
          >
            <Icon name="x" size={13} />
            <span>{t("ovpn.clear")}</span>
          </button>
        {/if}
      </div>
    </div>

    <textarea
      class="textarea mono server-input"
      rows="6"
      value={serverConfText}
      oninput={(e) => applyServerText(e.currentTarget.value)}
      placeholder={t("ovpn.cli.sourcePlaceholder")}
    ></textarea>

    {#if parsedServer}
      <div class="detected-bar">
        <span class="meta-badge">proto: {parsedServer.config.proto || "udp"}</span>
        <span class="meta-badge">port: {parsedServer.config.port || "1194"}</span>
        <span class="meta-badge">dev: {parsedServer.config.dev || "tun"}</span>
        {#if parsedServer.config.dataCiphers || parsedServer.config.ncpCiphers || parsedServer.config.cipher}
          <span class="meta-badge">
            cipher: {parsedServer.config.dataCiphers || parsedServer.config.ncpCiphers || parsedServer.config.cipher}
          </span>
        {/if}
        <span class="meta-badge">
          TLS: {parsedServer.config.inlineBlocks["tls-crypt"]
            ? "tls-crypt (inline)"
            : parsedServer.config.inlineBlocks["tls-auth"]
              ? "tls-auth (inline)"
              : parsedServer.config.tlsCryptFile
                ? "tls-crypt (file)"
                : parsedServer.config.tlsAuthFile
                  ? "tls-auth (file)"
                  : "none"}
        </span>
        <span class="meta-badge">
          CA: {parsedServer.config.inlineBlocks.ca
            ? t("ovpn.cli.caInline")
            : parsedServer.config.caFile || t("ovpn.cli.caMissing")}
        </span>
      </div>
    {/if}
  </div>

  <!-- 2. Client Options & Certificate Setup -->
  {#if parsedServer}
    <div class="cards-grid">
      <div class="section-card">
        <div class="section-head">
          <span class="section-title">
            <Icon name="settings" size={15} />
            {t("ovpn.cli.connTitle")}
          </span>
        </div>

        <div class="form-grid-2">
          <label class="field">
            <span class="label">{t("ovpn.cli.remoteHost")}</span>
            <input
              class="input mono"
              type="text"
              bind:value={remoteHost}
              placeholder="vpn.example.com"
            />
          </label>
          <label class="field">
            <span class="label">{t("ovpn.cli.remotePort")}</span>
            <input class="input mono" type="text" bind:value={remotePort} placeholder="1194" />
          </label>
          <label class="field">
            <span class="label">{t("ovpn.cli.clientName")}</span>
            <input class="input mono" type="text" bind:value={clientName} placeholder="client1" />
          </label>
          <label class="field">
            <span class="label">{t("ovpn.version.label")}</span>
            <select class="select mono" bind:value={version}>
              {#each VERSIONS as v (v)}
                <option value={v}>OpenVPN {v}</option>
              {/each}
            </select>
          </label>
          <label class="field">
            <span class="label">{t("ovpn.cli.fileExt")}</span>
            <select class="select mono" bind:value={fileExt}>
              <option value=".conf">.conf (client.conf)</option>
              <option value=".ovpn">.ovpn (OpenVPN GUI / Connect)</option>
            </select>
          </label>
          <label class="field">
            <span class="label">redirect-gateway</span>
            <select class="select" bind:value={redirectGateway}>
              <option value="">{t("ovpn.cli.redirectInherit")}</option>
              <option value="def1">def1</option>
              <option value="all">{t("ovpn.redirect.all")}</option>
            </select>
          </label>
        </div>

        {#if ccdClientSuggestions.length > 0}
          <div class="ccd-chips">
            <span class="mini-label">{t("ovpn.cli.ccdQuickPick")}:</span>
            {#each ccdClientSuggestions as cn (cn)}
              <button
                type="button"
                class="chip-btn mono"
                class:active={clientName === cn}
                onclick={() => pickCcdClient(cn)}
              >
                {cn}
              </button>
            {/each}
          </div>
        {/if}

        <div class="checkbox-row">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={nobind} />
            <span>nobind</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={persistKey} />
            <span>persist-key</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={persistTun} />
            <span>persist-tun</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={remoteCertTlsServer} />
            <span>remote-cert-tls server</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={authUserPass} />
            <span>auth-user-pass</span>
          </label>
        </div>

        <label class="field">
          <span class="label">{t("ovpn.cli.extraDirectives")}</span>
          <textarea
            class="textarea mono"
            rows="2"
            bind:value={extraDirectives}
            placeholder="pull-filter ignore redirect-gateway"
          ></textarea>
        </label>
      </div>

      <!-- Certificate Mode Card -->
      <div class="section-card">
        <div class="section-head">
          <span class="section-title">
            <Icon name="certificate" size={15} />
            {t("ovpn.cli.certTitle")}
          </span>
        </div>

        <div class="segmented cert-mode-seg">
          <button
            type="button"
            class:active={certMode === "auto-sign"}
            onclick={() => (certMode = "auto-sign")}
          >
            {t("ovpn.cli.certMode.autoSign")}
          </button>
          <button
            type="button"
            class:active={certMode === "manual-inline"}
            onclick={() => (certMode = "manual-inline")}
          >
            {t("ovpn.cli.certMode.manualInline")}
          </button>
          <button
            type="button"
            class:active={certMode === "external-placeholder"}
            onclick={() => (certMode = "external-placeholder")}
          >
            {t("ovpn.cli.certMode.external")}
          </button>
        </div>

        {#if certMode === "auto-sign"}
          <div class="auto-sign-box">
            <div class="ca-key-head">
              <span class="label">{t("ovpn.cli.caKeyInput")}</span>
              <input
                bind:this={caKeyFileInput}
                type="file"
                accept=".key,.pem,.txt"
                class="hidden-file"
                onchange={handleCaKeyUpload}
              />
              <button type="button" class="btn btn-sm" onclick={() => caKeyFileInput?.click()}>
                <Icon name="upload" size={13} />
                <span>{t("ovpn.cli.uploadCaKey")}</span>
              </button>
            </div>
            <textarea
              class="textarea mono"
              rows="4"
              bind:value={caKeyPem}
              placeholder="-----BEGIN PRIVATE KEY-----"
            ></textarea>
            <div class="form-grid-3">
              <label class="field">
                <span class="label">{t("ovpn.pki.keyAlg")}</span>
                <select class="select mono" bind:value={clientKeyPreset}>
                  {#each KEY_PRESETS as kp (kp)}
                    <option value={kp}>{kp}</option>
                  {/each}
                </select>
              </label>
              <label class="field">
                <span class="label">{t("ovpn.pki.validityDays")}</span>
                <input class="input mono" type="number" min="1" max="36500" bind:value={clientValidityDays} />
              </label>
              <label class="field">
                <span class="label">{t("ovpn.cli.caKeyPass")}</span>
                <input
                  class="input"
                  type="password"
                  bind:value={caKeyPassword}
                  placeholder={t("ovpn.optional")}
                />
              </label>
            </div>
            <div class="sign-action-row">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                onclick={handleSignClientCert}
                disabled={signing}
              >
                <Icon name="sparkles" size={13} />
                <span>{signing ? t("ovpn.cli.signing") : t("ovpn.cli.signNow")}</span>
              </button>
              {#if signedCertPem}
                <span class="signed-ok">
                  <Icon name="check-circle" size={13} />
                  {t("ovpn.cli.signedReady")} (CN={clientName || "client1"})
                </span>
              {/if}
            </div>
            {#if signError}
              <p class="error-text">{signError}</p>
            {/if}
          </div>
        {:else if certMode === "manual-inline"}
          <label class="field">
            <span class="label">&lt;cert&gt; PEM</span>
            <textarea
              class="textarea mono"
              rows="4"
              bind:value={manualCertPem}
              placeholder="-----BEGIN CERTIFICATE-----"
            ></textarea>
          </label>
          <label class="field">
            <span class="label">&lt;key&gt; PEM</span>
            <textarea
              class="textarea mono"
              rows="4"
              bind:value={manualKeyPem}
              placeholder="-----BEGIN PRIVATE KEY-----"
            ></textarea>
          </label>
        {:else}
          <p class="hint-text">{t("ovpn.cli.externalHint")}</p>
        {/if}
      </div>
    </div>

    <!-- 3. Generated client.conf preview -->
    <div class="file-preview-card">
      <div class="file-preview-bar">
        <div class="file-meta">
          <span class="mono file-name">{outputFilename}</span>
          <span class="meta-badge">OpenVPN {version}</span>
        </div>
        <div class="file-actions">
          <CopyButton text={clientOutput} />
          <button type="button" class="btn btn-primary btn-sm" onclick={downloadClientConf}>
            <Icon name="download" size={13} />
            <span>{t("ovpn.download")} {outputFilename}</span>
          </button>
          {#if onOpenInEditor}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => onOpenInEditor(clientOutput, outputFilename)}
            >
              <Icon name="pencil" size={13} />
              <span>{t("ovpn.openInEditor")}</span>
            </button>
          {/if}
        </div>
      </div>
      <pre class="conf-pre mono">{clientOutput}</pre>
    </div>
  {/if}
</div>

<style>
  .cli-layout {
    display: flex;
    flex-direction: column;
    gap: 14px;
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

  .server-input {
    font-size: 12px;
    line-height: 1.5;
  }

  .detected-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .meta-badge {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text-secondary);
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

  @media (max-width: 560px) {
    .form-grid-2,
    .form-grid-3 {
      grid-template-columns: 1fr;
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
    gap: 12px;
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

  .ccd-chips {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .mini-label {
    font-size: 12px;
    color: var(--text-muted);
  }

  .chip-btn {
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 12px;
    cursor: pointer;
  }

  .chip-btn.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--text);
  }

  .cert-mode-seg {
    flex-wrap: wrap;
  }

  .auto-sign-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .ca-key-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .sign-action-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .signed-ok {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--success, #16a34a);
  }

  .hint-text {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .error-text {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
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
</style>

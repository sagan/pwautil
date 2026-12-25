<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { inspectCertificateData, type InspectionResult } from "./containers";
  import { downloadBytes, downloadText, formatCertDate, getValidityStatus } from "./download";
  import { PassphraseRequiredError } from "./keys";
  import { verifyCertIssuedBy, type ParsedCertificate } from "./x509";

  interface Props {
    pemText: string;
    onSendToConvert: (certPem: string, keyPem?: string) => void;
    onSendAsCa: (caCertPem: string, caKeyPem: string) => void;
    onSendCsrToSign: (csrPem: string) => void;
  }

  let { pemText = $bindable(""), onSendToConvert, onSendAsCa, onSendCsrToSign }: Props = $props();

  let uploadedBytes = $state<Uint8Array | null>(null);
  let uploadedFileName = $state("");
  let password = $state("");
  let keyPassword = $state("");
  let needsPassword = $state(false);
  let showPassword = $state(false);
  let isDragging = $state(false);
  let parsing = $state(false);
  let error = $state("");
  let result = $state<InspectionResult | null>(null);
  let selectedCertIdx = $state(0);
  let chainLinks = $state<Record<number, boolean>>({});
  let fileInputEl = $state<HTMLInputElement | null>(null);

  let currentCert = $derived<ParsedCertificate | null>(
    result && result.certificates.length > 0
      ? result.certificates[Math.min(selectedCertIdx, result.certificates.length - 1)]
      : null,
  );

  // Auto-parse when pemText changes from cross-tab handoff or paste
  let lastAutoParsed = "";
  $effect(() => {
    const trimmed = pemText.trim();
    if (trimmed && trimmed !== lastAutoParsed && !uploadedBytes) {
      lastAutoParsed = trimmed;
      void runInspect();
    }
  });

  async function runInspect(withPassword?: string) {
    error = "";
    needsPassword = false;
    const input = uploadedBytes ?? pemText.trim();
    if (!input || (typeof input === "string" && !input)) {
      result = null;
      return;
    }

    parsing = true;
    try {
      const passToUse = withPassword !== undefined ? withPassword : password !== "" ? password : undefined;
      const keyPassToUse = keyPassword !== "" ? keyPassword : undefined;
      const inspected = await inspectCertificateData(input, passToUse, keyPassToUse);
      result = inspected;
      selectedCertIdx = 0;

      // Verify chain links if multiple certificates are present
      const links: Record<number, boolean> = {};
      if (inspected.certificates.length > 1) {
        for (let i = 0; i < inspected.certificates.length - 1; i++) {
          links[i] = await verifyCertIssuedBy(inspected.certificates[i], inspected.certificates[i + 1]);
        }
      }
      chainLinks = links;
    } catch (err) {
      if (err instanceof PassphraseRequiredError) {
        needsPassword = true;
        error = err.message;
      } else {
        error = err instanceof Error ? err.message : String(err);
      }
      result = null;
    } finally {
      parsing = false;
    }
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    const buf = await file.arrayBuffer();
    uploadedBytes = new Uint8Array(buf);
    uploadedFileName = file.name;
    pemText = "";
    lastAutoParsed = "";
    password = "";
    keyPassword = "";
    await runInspect();
  }

  function clearAll() {
    pemText = "";
    lastAutoParsed = "";
    uploadedBytes = null;
    uploadedFileName = "";
    password = "";
    keyPassword = "";
    needsPassword = false;
    error = "";
    result = null;
    chainLinks = {};
    if (fileInputEl) fileInputEl.value = "";
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    void handleFiles(e.dataTransfer?.files ?? null);
  }
</script>

<div class="inspect-wrap">
  <div
    class="drop-zone"
    class:dragging={isDragging}
    role="region"
    aria-label={t("cert.inspect.dropHint")}
    ondragover={(e) => {
      e.preventDefault();
      isDragging = true;
    }}
    ondragleave={() => (isDragging = false)}
    ondrop={handleDrop}
  >
    <div class="toolbar" style="margin-bottom: 8px;">
      <input
        bind:this={fileInputEl}
        type="file"
        accept=".pem,.crt,.cer,.der,.csr,.p10,.key,.p7b,.p7c,.p12,.pfx,.jks,.txt"
        style="display:none"
        onchange={(e) => void handleFiles(e.currentTarget.files)}
      />
      <button type="button" class="btn btn-primary btn-sm" onclick={() => fileInputEl?.click()}>
        <Icon name="upload" size={14} />
        <span>{t("cert.inspect.uploadFile")}</span>
      </button>
      {#if uploadedFileName}
        <span class="badge badge-primary">
          <Icon name="file" size={12} />
          {uploadedFileName} ({uploadedBytes?.length ?? 0} B)
        </span>
      {:else}
        <span class="hint-text">{t("cert.inspect.dropHint")}</span>
      {/if}
      <div class="toolbar-spacer"></div>
      <button type="button" class="btn btn-sm" onclick={() => void runInspect()} disabled={parsing}>
        <Icon name="search" size={14} />
        <span>{t("cert.inspect.parse")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={clearAll}
        disabled={!pemText && !uploadedBytes && !result}
      >
        <Icon name="trash" size={14} />
        <span>{t("common.clear")}</span>
      </button>
    </div>

    {#if !uploadedBytes}
      <textarea
        class="textarea mono cert-input"
        bind:value={pemText}
        placeholder={t("cert.inspect.placeholder")}
        spellcheck="false"
      ></textarea>
    {/if}

    {#if needsPassword || result?.format === "PKCS#12 (.p12/.pfx)" || result?.format === "JKS (.jks)" || password}
      <div class="pass-row">
        <div class="field-group" style="flex: 1; min-width: 200px;">
          <label class="field-label" for="inspect-pass">{t("cert.password")}</label>
          <div class="pass-input-wrap">
            <input
              id="inspect-pass"
              class="input mono"
              type={showPassword ? "text" : "password"}
              bind:value={password}
              placeholder={t("cert.inspect.passwordPlaceholder")}
              onkeydown={(e) => {
                if (e.key === "Enter") void runInspect(password);
              }}
            />
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onclick={() => (showPassword = !showPassword)}
              title={showPassword ? "Hide" : "Show"}
            >
              <Icon name={showPassword ? "eye-off" : "eye"} size={14} />
            </button>
          </div>
        </div>
        {#if result?.format === "JKS (.jks)" || uploadedFileName.toLowerCase().endsWith(".jks")}
          <div class="field-group" style="flex: 1; min-width: 180px;">
            <label class="field-label" for="inspect-keypass">{t("cert.keyPasswordOptional")}</label>
            <input
              id="inspect-keypass"
              class="input mono"
              type={showPassword ? "text" : "password"}
              bind:value={keyPassword}
              placeholder={t("cert.keyPasswordPlaceholder")}
              onkeydown={(e) => {
                if (e.key === "Enter") void runInspect(password);
              }}
            />
          </div>
        {/if}
        <button
          type="button"
          class="btn btn-primary"
          style="align-self: flex-end;"
          onclick={() => void runInspect(password)}
          disabled={parsing}
        >
          <Icon name="unlock" size={14} />
          <span>{t("cert.inspect.unlock")}</span>
        </button>
      </div>
    {/if}
  </div>

  {#if error}
    <div class="alert alert-error">{error}</div>
  {/if}

  {#if result}
    <div class="summary-bar">
      <span class="badge badge-primary">{t("cert.inspect.detectedFormat")}: {result.format}</span>
      {#if result.certificates.length > 0}
        <span class="badge">{t("cert.inspect.certCount", { count: result.certificates.length })}</span>
      {/if}
      {#if result.csrs.length > 0}
        <span class="badge">{t("cert.inspect.csrCount", { count: result.csrs.length })}</span>
      {/if}
      {#if result.privateKeys.length > 0}
        <span class="badge badge-warning">{t("cert.inspect.keyCount", { count: result.privateKeys.length })}</span>
      {/if}
      {#if result.pkcs12?.macVerified !== undefined}
        <span class="badge {result.pkcs12.macVerified ? 'badge-success' : 'badge-danger'}">
          MAC ({result.pkcs12.macAlgorithm}): {result.pkcs12.macVerified ? t("cert.valid") : t("cert.invalid")}
        </span>
      {/if}
      {#if result.jks?.integrityVerified !== undefined}
        <span class="badge {result.jks.integrityVerified ? 'badge-success' : 'badge-danger'}">
          JKS {t("cert.inspect.integrity")}: {result.jks.integrityVerified ? t("cert.valid") : t("cert.invalid")}
        </span>
      {/if}
      <div class="toolbar-spacer"></div>
      {#if result.certificates.length > 0}
        <button
          type="button"
          class="btn btn-sm"
          onclick={() =>
            onSendToConvert(
              result!.certificates.map((c) => c.pem).join("\n"),
              result!.privateKeys[0]?.pkcs8Pem ?? "",
            )}
        >
          <Icon name="file-swap" size={14} />
          <span>{t("cert.action.sendToConvert")}</span>
        </button>
      {/if}
      {#if result.certificates.length > 0 && result.privateKeys.length > 0}
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => onSendAsCa(result!.certificates[0].pem, result!.privateKeys[0].pkcs8Pem)}
        >
          <Icon name="pen-tool" size={14} />
          <span>{t("cert.action.useAsCa")}</span>
        </button>
      {/if}
    </div>

    {#each result.warnings as w}
      <div class="alert alert-warn">{w}</div>
    {/each}

    <!-- JKS Entries Overview -->
    {#if result.jks && result.jks.entries.length > 0}
      <div class="section-card">
        <div class="section-title">JKS KeyStore v{result.jks.version} ({result.jks.entries.length})</div>
        <table class="kv-table">
          <thead>
            <tr>
              <th>Alias</th>
              <th>{t("cert.type")}</th>
              <th>{t("cert.inspect.certsInEntry")}</th>
              <th>{t("cert.inspect.timestamp")}</th>
            </tr>
          </thead>
          <tbody>
            {#each result.jks.entries as entry}
              <tr>
                <td class="mono">{entry.alias}</td>
                <td><span class="badge">{entry.type}</span></td>
                <td>{entry.certificates.length}</td>
                <td class="mono">{formatCertDate(entry.timestamp)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}

    <!-- Certificates Section -->
    {#if result.certificates.length > 0 && currentCert}
      {@const status = getValidityStatus(currentCert.notBefore, currentCert.notAfter)}
      {#if result.certificates.length > 1}
        <div class="chain-tabs">
          {#each result.certificates as cert, i}
            {@const cn = cert.subject.find((d) => d.shortName === "CN")?.value || `#${i + 1}`}
            <button
              type="button"
              class="chain-tab"
              class:active={selectedCertIdx === i}
              onclick={() => (selectedCertIdx = i)}
            >
              <span class="chain-idx">#{i + 1}</span>
              <span class="chain-cn">{cn}</span>
              {#if cert.basicConstraints?.isCA}
                <span class="badge badge-primary">CA</span>
              {/if}
              {#if i < result.certificates.length - 1}
                <span
                  class="chain-link"
                  title={chainLinks[i] ? t("cert.inspect.chainVerified") : t("cert.inspect.chainUnverified")}
                >
                  {chainLinks[i] ? "✓" : "?"}
                </span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}

      <div class="section-card">
        <div class="card-header">
          <div class="card-header-left">
            <span class="section-title">
              {t("cert.inspect.x509Title")} (v{currentCert.version})
            </span>
            {#if status.state === "valid"}
              <span class="badge badge-success">
                {t("cert.status.valid", { days: status.daysRemaining })}
              </span>
            {:else if status.state === "expired"}
              <span class="badge badge-danger">
                {t("cert.status.expired", { days: status.daysRemaining })}
              </span>
            {:else}
              <span class="badge badge-warning">
                {t("cert.status.notYetValid", { days: status.daysRemaining })}
              </span>
            {/if}
            {#if currentCert.basicConstraints?.isCA}
              <span class="badge badge-primary">CA</span>
            {/if}
            {#if currentCert.isSelfSignedName}
              <span class="badge {currentCert.isSelfSignedVerified ? 'badge-success' : 'badge-warning'}">
                {currentCert.isSelfSignedVerified ? t("cert.inspect.selfSignedValid") : t("cert.inspect.selfSigned")}
              </span>
            {/if}
          </div>
          <div class="card-actions">
            <CopyButton text={currentCert.pem} label="PEM" />
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => downloadText(currentCert!.pem, "certificate.pem")}
            >
              <Icon name="download" size={14} />
              <span>.pem</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => downloadBytes(currentCert!.der, "certificate.der", "application/pkix-cert")}
            >
              <Icon name="download" size={14} />
              <span>.der</span>
            </button>
          </div>
        </div>

        <table class="kv-table">
          <tbody>
            <tr>
              <th style="width: 170px;">{t("cert.field.subject")}</th>
              <td class="mono">{currentCert.subjectString || "(empty)"}</td>
            </tr>
            <tr>
              <th>{t("cert.field.issuer")}</th>
              <td class="mono">{currentCert.issuerString || "(empty)"}</td>
            </tr>
            <tr>
              <th>{t("cert.field.serial")}</th>
              <td class="mono">{currentCert.serialFormatted}</td>
            </tr>
            <tr>
              <th>{t("cert.field.notBefore")}</th>
              <td class="mono">{formatCertDate(currentCert.notBefore)}</td>
            </tr>
            <tr>
              <th>{t("cert.field.notAfter")}</th>
              <td class="mono">{formatCertDate(currentCert.notAfter)}</td>
            </tr>
            <tr>
              <th>{t("cert.field.publicKey")}</th>
              <td class="mono">{currentCert.publicKey.summary}</td>
            </tr>
            <tr>
              <th>{t("cert.field.sigAlg")}</th>
              <td class="mono">{currentCert.signatureAlgorithm} ({currentCert.signatureAlgorithmOid})</td>
            </tr>
            {#if currentCert.san && currentCert.san.length > 0}
              <tr>
                <th>{t("cert.field.san")}</th>
                <td>
                  <div class="tag-list">
                    {#each currentCert.san as s}
                      <span class="badge mono">{s.type}: {s.value}</span>
                    {/each}
                  </div>
                </td>
              </tr>
            {/if}
            <tr>
              <th>SHA-256</th>
              <td class="fp-cell">
                <span class="mono">{currentCert.fingerprintSha256}</span>
                <CopyButton text={currentCert.fingerprintSha256} variant="ghost" />
              </td>
            </tr>
            <tr>
              <th>SHA-1</th>
              <td class="fp-cell">
                <span class="mono">{currentCert.fingerprintSha1}</span>
                <CopyButton text={currentCert.fingerprintSha1} variant="ghost" />
              </td>
            </tr>
            <tr>
              <th>MD5</th>
              <td class="fp-cell">
                <span class="mono">{currentCert.fingerprintMd5}</span>
                <CopyButton text={currentCert.fingerprintMd5} variant="ghost" />
              </td>
            </tr>
          </tbody>
        </table>

        {#if currentCert.extensions.length > 0}
          <div class="sub-section">
            <div class="sub-title">{t("cert.field.extensions")} ({currentCert.extensions.length})</div>
            <table class="kv-table">
              <thead>
                <tr>
                  <th style="width: 220px;">{t("cert.field.extName")}</th>
                  <th style="width: 80px;">{t("cert.field.critical")}</th>
                  <th>{t("cert.field.extValue")}</th>
                </tr>
              </thead>
              <tbody>
                {#each currentCert.extensions as ext}
                  <tr>
                    <td>
                      <div>{ext.name}</div>
                      <div class="muted-oid mono">{ext.oid}</div>
                    </td>
                    <td>
                      {#if ext.critical}
                        <span class="badge badge-warning">Critical</span>
                      {:else}
                        <span class="muted-oid">No</span>
                      {/if}
                    </td>
                    <td class="mono">{ext.summary}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>
    {/if}

    <!-- CSR Section -->
    {#each result.csrs as csr, idx}
      <div class="section-card">
        <div class="card-header">
          <div class="card-header-left">
            <span class="section-title">{t("cert.inspect.csrTitle")} #{idx + 1}</span>
            <span class="badge {csr.signatureValid ? 'badge-success' : 'badge-danger'}">
              {csr.signatureValid ? t("cert.inspect.sigValid") : t("cert.inspect.sigInvalid")}
            </span>
          </div>
          <div class="card-actions">
            <button type="button" class="btn btn-sm btn-primary" onclick={() => onSendCsrToSign(csr.pem)}>
              <Icon name="pen-tool" size={14} />
              <span>{t("cert.action.signThisCsr")}</span>
            </button>
            <CopyButton text={csr.pem} label="PEM" />
          </div>
        </div>
        <table class="kv-table">
          <tbody>
            <tr>
              <th style="width: 170px;">{t("cert.field.subject")}</th>
              <td class="mono">{csr.subjectString || "(empty)"}</td>
            </tr>
            <tr>
              <th>{t("cert.field.publicKey")}</th>
              <td class="mono">{csr.publicKey.summary}</td>
            </tr>
            <tr>
              <th>{t("cert.field.sigAlg")}</th>
              <td class="mono">{csr.signatureAlgorithm}</td>
            </tr>
            {#if csr.san && csr.san.length > 0}
              <tr>
                <th>{t("cert.field.san")}</th>
                <td>
                  <div class="tag-list">
                    {#each csr.san as s}
                      <span class="badge mono">{s.type}: {s.value}</span>
                    {/each}
                  </div>
                </td>
              </tr>
            {/if}
            <tr>
              <th>SPKI SHA-256</th>
              <td class="mono">{csr.publicKey.fingerprintSha256}</td>
            </tr>
          </tbody>
        </table>
      </div>
    {/each}

    <!-- Private Keys Section -->
    {#each result.privateKeys as key, idx}
      <div class="section-card">
        <div class="card-header">
          <div class="card-header-left">
            <span class="section-title">{t("cert.inspect.keyTitle")} #{idx + 1}</span>
            <span class="badge badge-warning">{key.sourceFormat}</span>
            {#if key.encrypted}
              <span class="badge badge-success">{t("cert.inspect.decrypted")}</span>
            {/if}
          </div>
          <div class="card-actions">
            <CopyButton text={key.pkcs8Pem} label="PKCS#8 PEM" />
            <CopyButton text={key.publicKey.spkiPem} label={t("cert.publicKey")} />
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => downloadText(key.pkcs8Pem, "private.key")}
            >
              <Icon name="download" size={14} />
              <span>.key</span>
            </button>
          </div>
        </div>
        <table class="kv-table">
          <tbody>
            <tr>
              <th style="width: 170px;">{t("cert.field.algorithm")}</th>
              <td class="mono">{key.summary}</td>
            </tr>
            {#if key.encryptionInfo}
              <tr>
                <th>{t("cert.field.encryption")}</th>
                <td class="mono">{key.encryptionInfo}</td>
              </tr>
            {/if}
            <tr>
              <th>SPKI SHA-256</th>
              <td class="fp-cell">
                <span class="mono">{key.publicKey.fingerprintSha256}</span>
                <CopyButton text={key.publicKey.fingerprintSha256} variant="ghost" />
              </td>
            </tr>
            {#if result.certificates.length > 0}
              {@const matches = result.certificates[0].publicKey.fingerprintSha256 === key.publicKey.fingerprintSha256}
              <tr>
                <th>{t("cert.inspect.keyCertMatch")}</th>
                <td>
                  <span class="badge {matches ? 'badge-success' : 'badge-danger'}">
                    {matches ? t("cert.match.yes") : t("cert.match.no")}
                  </span>
                </td>
              </tr>
            {/if}
          </tbody>
        </table>
      </div>
    {/each}
  {/if}
</div>

<style>
  .inspect-wrap {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .drop-zone {
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-md);
    padding: 12px;
    background: var(--bg);
    transition: border-color 0.15s, background 0.15s;
  }

  .drop-zone.dragging {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .hint-text {
    font-size: 12px;
    color: var(--text-muted);
  }

  .cert-input {
    min-height: 150px;
    font-size: 12px;
  }

  .pass-row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .pass-input-wrap {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .summary-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .alert-warn {
    background: var(--warning-soft);
    color: var(--warning);
    border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
  }

  .chain-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chain-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    font-size: 12px;
  }

  .chain-tab.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .chain-idx {
    opacity: 0.7;
    font-family: var(--font-mono);
  }

  .chain-link {
    font-weight: 700;
    color: var(--success);
  }

  .section-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    background: var(--bg);
  }

  .card-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }

  .card-header-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .card-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .section-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }

  .sub-section {
    margin-top: 14px;
  }

  .sub-title {
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin-bottom: 8px;
  }

  .tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .fp-cell {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .muted-oid {
    font-size: 11px;
    color: var(--text-muted);
  }
</style>

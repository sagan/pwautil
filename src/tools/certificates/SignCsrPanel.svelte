<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadText } from "./download";
  import { parsePrivateKeyInput, type HashAlg, type KeyUsageFlag } from "./keys";
  import {
    parseCertificatePem,
    parseCsrInput,
    parseSanText,
    signCsrWithCa,
    type EkuFlag,
    type ParsedCertificate,
    type ParsedCsr,
  } from "./x509";

  interface Props {
    csrPem: string;
    caCertPem: string;
    caKeyPem: string;
    onInspectPem: (pem: string) => void;
    onSendToConvert: (certPem: string, keyPem?: string) => void;
  }

  let {
    csrPem = $bindable(""),
    caCertPem = $bindable(""),
    caKeyPem = $bindable(""),
    onInspectPem,
    onSendToConvert,
  }: Props = $props();

  let caKeyPass = $state("");
  let validityDays = $state(365);
  let serialHex = $state("");
  let hashAlg = $state<HashAlg>("SHA-256");
  let copySanFromCsr = $state(true);
  let extraSanText = $state("");
  let isCA = $state(false);
  let pathLenStr = $state("");
  let keyUsage = $state<KeyUsageFlag[]>(["digitalSignature", "keyEncipherment"]);
  let extKeyUsage = $state<EkuFlag[]>(["serverAuth"]);

  let parsedCsr = $state<ParsedCsr | null>(null);
  let csrPreviewError = $state("");
  let parsedCaCert = $state<ParsedCertificate | null>(null);
  let caPreviewError = $state("");

  let signing = $state(false);
  let signError = $state("");
  let signedCertPem = $state("");
  let fullChainPem = $state("");
  let signSummary = $state("");

  let csrFileEl = $state<HTMLInputElement | null>(null);
  let caCertFileEl = $state<HTMLInputElement | null>(null);
  let caKeyFileEl = $state<HTMLInputElement | null>(null);

  const ALL_KEY_USAGES: { id: KeyUsageFlag; label: string }[] = [
    { id: "digitalSignature", label: "Digital Signature" },
    { id: "keyEncipherment", label: "Key Encipherment" },
    { id: "keyAgreement", label: "Key Agreement" },
    { id: "keyCertSign", label: "Certificate Sign (CA)" },
    { id: "cRLSign", label: "CRL Sign (CA)" },
    { id: "nonRepudiation", label: "Non Repudiation" },
  ];

  const ALL_EKUS: { id: EkuFlag; label: string }[] = [
    { id: "serverAuth", label: "Server Auth (TLS)" },
    { id: "clientAuth", label: "Client Auth (mTLS)" },
    { id: "codeSigning", label: "Code Signing" },
    { id: "emailProtection", label: "Email Protection" },
    { id: "timeStamping", label: "Time Stamping" },
  ];

  // Live preview of CSR
  $effect(() => {
    const raw = csrPem.trim();
    if (!raw) {
      parsedCsr = null;
      csrPreviewError = "";
      return;
    }
    let cancelled = false;
    void parseCsrInput(raw)
      .then((c) => {
        if (!cancelled) {
          parsedCsr = c;
          csrPreviewError = "";
        }
      })
      .catch((err) => {
        if (!cancelled) {
          parsedCsr = null;
          csrPreviewError = err instanceof Error ? err.message : String(err);
        }
      });
    return () => {
      cancelled = true;
    };
  });

  // Live preview of CA cert
  $effect(() => {
    const raw = caCertPem.trim();
    if (!raw) {
      parsedCaCert = null;
      caPreviewError = "";
      return;
    }
    let cancelled = false;
    void parseCertificatePem(raw)
      .then((list) => {
        if (!cancelled) {
          parsedCaCert = list[0];
          caPreviewError = "";
        }
      })
      .catch((err) => {
        if (!cancelled) {
          parsedCaCert = null;
          caPreviewError = err instanceof Error ? err.message : String(err);
        }
      });
    return () => {
      cancelled = true;
    };
  });

  function applyPreset(kind: "server" | "client" | "intermediateCa") {
    if (kind === "server") {
      isCA = false;
      pathLenStr = "";
      keyUsage = ["digitalSignature", "keyEncipherment"];
      extKeyUsage = ["serverAuth"];
      validityDays = 365;
    } else if (kind === "client") {
      isCA = false;
      pathLenStr = "";
      keyUsage = ["digitalSignature"];
      extKeyUsage = ["clientAuth"];
      validityDays = 365;
    } else {
      isCA = true;
      pathLenStr = "0";
      keyUsage = ["keyCertSign", "cRLSign", "digitalSignature"];
      extKeyUsage = [];
      validityDays = 1825;
    }
  }

  function toggleKu(flag: KeyUsageFlag) {
    keyUsage = keyUsage.includes(flag) ? keyUsage.filter((k) => k !== flag) : [...keyUsage, flag];
  }

  function toggleEku(flag: EkuFlag) {
    extKeyUsage = extKeyUsage.includes(flag) ? extKeyUsage.filter((k) => k !== flag) : [...extKeyUsage, flag];
  }

  async function readTextFile(files: FileList | null, cb: (text: string) => void) {
    if (!files || files.length === 0) return;
    cb(await files[0].text());
  }

  async function runSign() {
    signError = "";
    signedCertPem = "";
    fullChainPem = "";
    signSummary = "";

    if (!csrPem.trim() || !caCertPem.trim() || !caKeyPem.trim()) {
      signError = t("cert.sign.errMissingInputs");
      return;
    }

    signing = true;
    try {
      const csr = await parseCsrInput(csrPem.trim());
      if (!csr.signatureValid) {
        throw new Error(t("cert.sign.errInvalidCsrSig"));
      }
      const caCerts = await parseCertificatePem(caCertPem.trim());
      const caCert = caCerts[0];
      const caPrivateKey = await parsePrivateKeyInput(
        caKeyPem.trim(),
        caKeyPass !== "" ? caKeyPass : undefined,
      );

      const combinedSan = [
        ...(copySanFromCsr && csr.san ? csr.san : []),
        ...parseSanText(extraSanText),
      ];
      // Deduplicate SAN entries
      const seen = new Set<string>();
      const san = combinedSan.filter((s) => {
        const k = `${s.type}:${s.value}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      const pathLen = isCA && pathLenStr.trim() !== "" ? parseInt(pathLenStr.trim(), 10) : undefined;
      const res = await signCsrWithCa({
        csr,
        caCert,
        caPrivateKey,
        hashAlg,
        validityDays: Math.max(1, Number(validityDays) || 365),
        serialHex: serialHex.trim() || undefined,
        isCA,
        pathLen: Number.isNaN(pathLen) ? undefined : pathLen,
        keyUsage,
        extKeyUsage,
        san,
      });

      signedCertPem = res.cert.pem;
      fullChainPem = res.fullChainPem;
      signSummary = `${t("cert.sign.done")} · Serial ${res.cert.serialFormatted} · ${res.cert.signatureAlgorithm}`;
    } catch (err) {
      signError = err instanceof Error ? err.message : String(err);
    } finally {
      signing = false;
    }
  }
</script>

<div class="sign-wrap">
  <div class="split-grid">
    <!-- Left: CSR & CA Inputs -->
    <div class="col-card">
      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="s-csr">1. CSR (PKCS#10 PEM)</label>
          <input
            bind:this={csrFileEl}
            type="file"
            accept=".csr,.pem,.p10,.txt"
            style="display:none"
            onchange={(e) => void readTextFile(e.currentTarget.files, (txt) => (csrPem = txt))}
          />
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => csrFileEl?.click()}>
            <Icon name="upload" size={13} />
            <span>.csr</span>
          </button>
        </div>
        <textarea
          id="s-csr"
          class="textarea mono small-ta"
          bind:value={csrPem}
          placeholder="-----BEGIN CERTIFICATE REQUEST-----"
          spellcheck="false"
        ></textarea>
        {#if parsedCsr}
          <div class="preview-pill">
            <span class="badge {parsedCsr.signatureValid ? 'badge-success' : 'badge-danger'}">
              {parsedCsr.signatureValid ? "CSR ✓" : "CSR ✗"}
            </span>
            <span class="mono">{parsedCsr.subjectString}</span>
            <span class="muted">({parsedCsr.publicKey.summary})</span>
          </div>
        {:else if csrPreviewError}
          <div class="inline-err">{csrPreviewError}</div>
        {/if}
      </div>

      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="s-cacert">2. {t("cert.sign.caCert")}</label>
          <input
            bind:this={caCertFileEl}
            type="file"
            accept=".crt,.pem,.cer"
            style="display:none"
            onchange={(e) => void readTextFile(e.currentTarget.files, (txt) => (caCertPem = txt))}
          />
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => caCertFileEl?.click()}>
            <Icon name="upload" size={13} />
            <span>.crt</span>
          </button>
        </div>
        <textarea
          id="s-cacert"
          class="textarea mono small-ta"
          bind:value={caCertPem}
          placeholder="-----BEGIN CERTIFICATE-----"
          spellcheck="false"
        ></textarea>
        {#if parsedCaCert}
          <div class="preview-pill">
            <span class="badge {parsedCaCert.basicConstraints?.isCA ? 'badge-primary' : 'badge-warning'}">
              {parsedCaCert.basicConstraints?.isCA ? "CA ✓" : "Non-CA"}
            </span>
            <span class="mono">{parsedCaCert.subjectString}</span>
          </div>
        {:else if caPreviewError}
          <div class="inline-err">{caPreviewError}</div>
        {/if}
      </div>

      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="s-cakey">3. {t("cert.sign.caKey")}</label>
          <input
            bind:this={caKeyFileEl}
            type="file"
            accept=".key,.pem"
            style="display:none"
            onchange={(e) => void readTextFile(e.currentTarget.files, (txt) => (caKeyPem = txt))}
          />
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => caKeyFileEl?.click()}>
            <Icon name="upload" size={13} />
            <span>.key</span>
          </button>
        </div>
        <textarea
          id="s-cakey"
          class="textarea mono small-ta"
          bind:value={caKeyPem}
          placeholder="-----BEGIN PRIVATE KEY-----"
          spellcheck="false"
        ></textarea>
        <input
          class="input mono"
          type="password"
          bind:value={caKeyPass}
          placeholder={t("cert.sign.caKeyPassPlaceholder")}
        />
      </div>
    </div>

    <!-- Right: Signing Options -->
    <div class="col-card">
      <div class="section-subtitle">{t("cert.sign.optionsTitle")}</div>

      <div class="row-actions">
        <button type="button" class="btn btn-sm" onclick={() => applyPreset("server")}>
          {t("cert.profile.server")}
        </button>
        <button type="button" class="btn btn-sm" onclick={() => applyPreset("client")}>
          {t("cert.profile.client")}
        </button>
        <button type="button" class="btn btn-sm" onclick={() => applyPreset("intermediateCa")}>
          {t("cert.profile.intermediateCa")}
        </button>
      </div>

      <div class="grid-2">
        <div class="field-group">
          <label class="field-label" for="s-days">{t("cert.gen.validityDays")}</label>
          <input id="s-days" class="input mono" type="number" min="1" max="36500" bind:value={validityDays} />
        </div>
        <div class="field-group">
          <label class="field-label" for="s-hash">{t("cert.gen.hashAlg")}</label>
          <select id="s-hash" class="select" bind:value={hashAlg}>
            <option value="SHA-256">SHA-256</option>
            <option value="SHA-384">SHA-384</option>
            <option value="SHA-512">SHA-512</option>
          </select>
        </div>
      </div>

      <div class="field-group">
        <label class="field-label" for="s-serial">{t("cert.gen.serialOptional")}</label>
        <input id="s-serial" class="input mono" bind:value={serialHex} placeholder="Auto random 128-bit" />
      </div>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={copySanFromCsr} />
        <span>
          {t("cert.sign.copySanFromCsr")}
          {#if parsedCsr?.san && parsedCsr.san.length > 0}
            ({parsedCsr.san.length})
          {/if}
        </span>
      </label>

      <div class="field-group">
        <label class="field-label" for="s-san">{t("cert.sign.extraSan")}</label>
        <textarea
          id="s-san"
          class="textarea mono tiny-ta"
          bind:value={extraSanText}
          placeholder="api.example.com&#10;10.0.0.1"
          spellcheck="false"
        ></textarea>
      </div>

      <div class="ca-row">
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={isCA} />
          <span>Basic Constraints: CA = TRUE</span>
        </label>
        {#if isCA}
          <input class="input mono" style="width: 110px;" bind:value={pathLenStr} placeholder="pathLen" />
        {/if}
      </div>

      <div class="field-group">
        <span class="field-label">Key Usage</span>
        <div class="check-grid">
          {#each ALL_KEY_USAGES as ku}
            <label class="checkbox-label">
              <input type="checkbox" checked={keyUsage.includes(ku.id)} onchange={() => toggleKu(ku.id)} />
              <span>{ku.label}</span>
            </label>
          {/each}
        </div>
      </div>

      <div class="field-group">
        <span class="field-label">Extended Key Usage</span>
        <div class="check-grid">
          {#each ALL_EKUS as eku}
            <label class="checkbox-label">
              <input type="checkbox" checked={extKeyUsage.includes(eku.id)} onchange={() => toggleEku(eku.id)} />
              <span>{eku.label}</span>
            </label>
          {/each}
        </div>
      </div>

      <button type="button" class="btn btn-primary" onclick={() => void runSign()} disabled={signing}>
        <Icon name="pen-tool" size={15} />
        <span>{signing ? t("cert.working") : t("cert.sign.btnSign")}</span>
      </button>
    </div>
  </div>

  {#if signError}
    <div class="alert alert-error">{signError}</div>
  {/if}

  {#if signedCertPem}
    <div class="alert alert-success" style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
      <span>{signSummary}</span>
      <div class="row-actions">
        <button type="button" class="btn btn-sm" onclick={() => onInspectPem(fullChainPem)}>
          <Icon name="search" size={14} />
          <span>{t("cert.action.inspect")}</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={() => onSendToConvert(fullChainPem)}>
          <Icon name="file-swap" size={14} />
          <span>{t("cert.action.sendToConvert")}</span>
        </button>
      </div>
    </div>

    <div class="split-grid">
      <div class="col-card">
        <div class="field-header">
          <span class="field-label">{t("cert.sign.signedCert")} (PEM)</span>
          <div class="row-actions">
            <CopyButton text={signedCertPem} />
            <button type="button" class="btn btn-sm" onclick={() => downloadText(signedCertPem, "signed.crt")}>
              <Icon name="download" size={14} />
              <span>signed.crt</span>
            </button>
          </div>
        </div>
        <textarea class="textarea mono out-ta" readonly value={signedCertPem}></textarea>
      </div>

      <div class="col-card">
        <div class="field-header">
          <span class="field-label">{t("cert.sign.fullChain")} (PEM)</span>
          <div class="row-actions">
            <CopyButton text={fullChainPem} />
            <button type="button" class="btn btn-sm" onclick={() => downloadText(fullChainPem, "fullchain.pem")}>
              <Icon name="download" size={14} />
              <span>fullchain.pem</span>
            </button>
          </div>
        </div>
        <textarea class="textarea mono out-ta" readonly value={fullChainPem}></textarea>
      </div>
    </div>
  {/if}
</div>

<style>
  .sign-wrap {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .col-card {
    display: flex;
    flex-direction: column;
    gap: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    background: var(--bg);
  }

  .section-subtitle {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .ca-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .check-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
  }

  .small-ta {
    min-height: 105px;
    font-size: 12px;
  }

  .tiny-ta {
    min-height: 70px;
    font-size: 12px;
  }

  .out-ta {
    min-height: 200px;
    font-size: 12px;
  }

  .preview-pill {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    padding: 6px 8px;
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
  }

  .muted {
    color: var(--text-muted);
  }

  .inline-err {
    font-size: 12px;
    color: var(--danger);
  }

  .row-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
  }
</style>

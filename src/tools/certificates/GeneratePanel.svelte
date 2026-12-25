<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { downloadText } from "./download";
  import {
    encryptPkcs8PrivateKey,
    parsePrivateKeyInput,
    type HashAlg,
    type KeyPreset,
    type KeyUsageFlag,
  } from "./keys";
  import {
    generateCsr,
    generateSelfSignedCertificate,
    parseSanText,
    type EkuFlag,
  } from "./x509";

  interface Props {
    onInspectPem: (pem: string) => void;
    onSendToConvert: (certPem: string, keyPem?: string) => void;
    onSendAsCa: (caCertPem: string, caKeyPem: string) => void;
    onSendCsrToSign: (csrPem: string) => void;
  }

  let { onInspectPem, onSendToConvert, onSendAsCa, onSendCsrToSign }: Props = $props();

  type GenMode = "selfSigned" | "csr";
  type ProfilePreset = "server" | "ca" | "client" | "custom";

  let genMode = $state<GenMode>("selfSigned");
  let profile = $state<ProfilePreset>("server");
  let keyPreset = $state<KeyPreset>("EC-P256");
  let hashAlg = $state<HashAlg>("SHA-256");
  let useExistingKey = $state(false);
  let existingKeyPem = $state("");
  let existingKeyPass = $state("");

  // Subject DN
  let cn = $state("example.com");
  let org = $state("");
  let ou = $state("");
  let country = $state("");
  let stateName = $state("");
  let locality = $state("");
  let email = $state("");

  // Extensions & Validity
  let sanText = $state("example.com\n*.example.com\n127.0.0.1");
  let validityDays = $state(365);
  let serialHex = $state("");
  let isCA = $state(false);
  let pathLenStr = $state("");
  let keyUsage = $state<KeyUsageFlag[]>(["digitalSignature", "keyEncipherment"]);
  let extKeyUsage = $state<EkuFlag[]>(["serverAuth"]);

  // Optional output key encryption
  let encryptKeyPass = $state("");

  // Output
  let generating = $state(false);
  let error = $state("");
  let outPrimaryPem = $state("");
  let outPrivateKeyPem = $state("");
  let outPublicKeyPem = $state("");
  let outSummary = $state("");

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

  function applyProfile(p: ProfilePreset) {
    profile = p;
    if (p === "server") {
      isCA = false;
      pathLenStr = "";
      keyUsage = ["digitalSignature", "keyEncipherment"];
      extKeyUsage = ["serverAuth"];
      if (validityDays > 825) validityDays = 365;
    } else if (p === "ca") {
      isCA = true;
      pathLenStr = "1";
      keyUsage = ["keyCertSign", "cRLSign", "digitalSignature"];
      extKeyUsage = [];
      validityDays = 3650;
      if (cn === "example.com") cn = "My Local Root CA";
      sanText = "";
    } else if (p === "client") {
      isCA = false;
      pathLenStr = "";
      keyUsage = ["digitalSignature"];
      extKeyUsage = ["clientAuth"];
      validityDays = 365;
    }
  }

  function toggleKu(flag: KeyUsageFlag) {
    profile = "custom";
    if (keyUsage.includes(flag)) {
      keyUsage = keyUsage.filter((k) => k !== flag);
    } else {
      keyUsage = [...keyUsage, flag];
    }
  }

  function toggleEku(flag: EkuFlag) {
    profile = "custom";
    if (extKeyUsage.includes(flag)) {
      extKeyUsage = extKeyUsage.filter((k) => k !== flag);
    } else {
      extKeyUsage = [...extKeyUsage, flag];
    }
  }

  async function runGenerate() {
    error = "";
    outPrimaryPem = "";
    outPrivateKeyPem = "";
    outPublicKeyPem = "";
    outSummary = "";

    if (!cn.trim() && !org.trim()) {
      error = t("cert.gen.errNoSubject");
      return;
    }

    generating = true;
    try {
      const existingPrivateKey =
        useExistingKey && existingKeyPem.trim()
          ? await parsePrivateKeyInput(
              existingKeyPem.trim(),
              existingKeyPass !== "" ? existingKeyPass : undefined,
            )
          : undefined;

      const subject = {
        CN: cn.trim() || undefined,
        O: org.trim() || undefined,
        OU: ou.trim() || undefined,
        C: country.trim().toUpperCase().slice(0, 2) || undefined,
        ST: stateName.trim() || undefined,
        L: locality.trim() || undefined,
        emailAddress: email.trim() || undefined,
      };
      const san = parseSanText(sanText);

      if (genMode === "selfSigned") {
        const pathLen = isCA && pathLenStr.trim() !== "" ? parseInt(pathLenStr.trim(), 10) : undefined;
        const res = await generateSelfSignedCertificate({
          subject,
          keyPreset,
          existingPrivateKey,
          hashAlg,
          validityDays: Math.max(1, Number(validityDays) || 365),
          serialHex: serialHex.trim() || undefined,
          isCA,
          pathLen: Number.isNaN(pathLen) ? undefined : pathLen,
          keyUsage,
          extKeyUsage,
          san,
        });

        outPrimaryPem = res.cert.pem;
        outPublicKeyPem = res.privateKey.publicKey.spkiPem;
        if (encryptKeyPass) {
          const enc = await encryptPkcs8PrivateKey(res.privateKey.pkcs8Der, encryptKeyPass);
          outPrivateKeyPem = enc.pem;
        } else {
          outPrivateKeyPem = res.privateKey.pkcs8Pem;
        }
        outSummary = `${t("cert.gen.doneCert")} · ${res.cert.publicKey.summary} · ${res.cert.signatureAlgorithm}`;
      } else {
        const res = await generateCsr({
          subject,
          keyPreset,
          existingPrivateKey,
          hashAlg,
          san,
          keyUsage: keyUsage.length > 0 ? keyUsage : undefined,
          extKeyUsage: extKeyUsage.length > 0 ? extKeyUsage : undefined,
        });

        outPrimaryPem = res.csr.pem;
        outPublicKeyPem = res.privateKey.publicKey.spkiPem;
        if (encryptKeyPass) {
          const enc = await encryptPkcs8PrivateKey(res.privateKey.pkcs8Der, encryptKeyPass);
          outPrivateKeyPem = enc.pem;
        } else {
          outPrivateKeyPem = res.privateKey.pkcs8Pem;
        }
        outSummary = `${t("cert.gen.doneCsr")} · ${res.csr.publicKey.summary} · ${res.csr.signatureAlgorithm}`;
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      generating = false;
    }
  }
</script>

<div class="gen-wrap">
  <div class="toolbar">
    <div class="segmented">
      <button type="button" class:active={genMode === "selfSigned"} onclick={() => (genMode = "selfSigned")}>
        {t("cert.gen.modeSelfSigned")}
      </button>
      <button type="button" class:active={genMode === "csr"} onclick={() => (genMode = "csr")}>
        {t("cert.gen.modeCsr")}
      </button>
    </div>

    {#if genMode === "selfSigned"}
      <div class="segmented">
        <button type="button" class:active={profile === "server"} onclick={() => applyProfile("server")}>
          {t("cert.profile.server")}
        </button>
        <button type="button" class:active={profile === "ca"} onclick={() => applyProfile("ca")}>
          {t("cert.profile.ca")}
        </button>
        <button type="button" class:active={profile === "client"} onclick={() => applyProfile("client")}>
          {t("cert.profile.client")}
        </button>
      </div>
    {/if}
  </div>

  <div class="split-grid">
    <!-- Left: Subject & SAN -->
    <div class="col-card">
      <div class="section-subtitle">{t("cert.gen.subjectInfo")}</div>
      <div class="grid-2">
        <div class="field-group">
          <label class="field-label" for="g-cn">Common Name (CN) *</label>
          <input id="g-cn" class="input" bind:value={cn} placeholder="example.com" />
        </div>
        <div class="field-group">
          <label class="field-label" for="g-o">Organization (O)</label>
          <input id="g-o" class="input" bind:value={org} placeholder="My Org" />
        </div>
        <div class="field-group">
          <label class="field-label" for="g-ou">Org Unit (OU)</label>
          <input id="g-ou" class="input" bind:value={ou} placeholder="Engineering" />
        </div>
        <div class="field-group">
          <label class="field-label" for="g-c">Country (C)</label>
          <input id="g-c" class="input" bind:value={country} maxlength="2" placeholder="CN / US" />
        </div>
        <div class="field-group">
          <label class="field-label" for="g-st">State / Province (ST)</label>
          <input id="g-st" class="input" bind:value={stateName} placeholder="Shanghai" />
        </div>
        <div class="field-group">
          <label class="field-label" for="g-l">Locality / City (L)</label>
          <input id="g-l" class="input" bind:value={locality} placeholder="Shanghai" />
        </div>
      </div>
      <div class="field-group">
        <label class="field-label" for="g-email">Email</label>
        <input id="g-email" class="input" bind:value={email} placeholder="admin@example.com" />
      </div>

      <div class="field-group">
        <label class="field-label" for="g-san">{t("cert.gen.sanLabel")}</label>
        <textarea
          id="g-san"
          class="textarea mono tiny-ta"
          bind:value={sanText}
          placeholder="example.com&#10;*.example.com&#10;127.0.0.1&#10;URI:https://example.com"
          spellcheck="false"
        ></textarea>
      </div>
    </div>

    <!-- Right: Key & Extensions -->
    <div class="col-card">
      <div class="section-subtitle">{t("cert.gen.keyAndOptions")}</div>
      <div class="grid-2">
        <div class="field-group">
          <label class="field-label" for="g-alg">{t("cert.gen.keyAlgorithm")}</label>
          <select id="g-alg" class="select" bind:value={keyPreset} disabled={useExistingKey}>
            <option value="EC-P256">ECDSA P-256 (secp256r1)</option>
            <option value="EC-P384">ECDSA P-384 (secp384r1)</option>
            <option value="Ed25519">Ed25519</option>
            <option value="RSA-2048">RSA 2048-bit</option>
            <option value="RSA-3072">RSA 3072-bit</option>
            <option value="RSA-4096">RSA 4096-bit</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="g-hash">{t("cert.gen.hashAlg")}</label>
          <select id="g-hash" class="select" bind:value={hashAlg} disabled={!useExistingKey && keyPreset === "Ed25519"}>
            <option value="SHA-256">SHA-256</option>
            <option value="SHA-384">SHA-384</option>
            <option value="SHA-512">SHA-512</option>
          </select>
        </div>
      </div>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={useExistingKey} />
        <span>{t("cert.gen.reuseKey")}</span>
      </label>

      {#if useExistingKey}
        <textarea
          class="textarea mono tiny-ta"
          bind:value={existingKeyPem}
          placeholder="-----BEGIN PRIVATE KEY-----"
          spellcheck="false"
        ></textarea>
        <input
          class="input mono"
          type="password"
          bind:value={existingKeyPass}
          placeholder={t("cert.convert.currentKeyPassPlaceholder")}
        />
      {/if}

      {#if genMode === "selfSigned"}
        <div class="grid-2">
          <div class="field-group">
            <label class="field-label" for="g-days">{t("cert.gen.validityDays")}</label>
            <input id="g-days" class="input mono" type="number" min="1" max="36500" bind:value={validityDays} />
          </div>
          <div class="field-group">
            <label class="field-label" for="g-serial">{t("cert.gen.serialOptional")}</label>
            <input id="g-serial" class="input mono" bind:value={serialHex} placeholder="Auto random 128-bit" />
          </div>
        </div>

        <div class="ca-row">
          <label class="checkbox-label">
            <input
              type="checkbox"
              bind:checked={isCA}
              onchange={() => (profile = "custom")}
            />
            <span>Basic Constraints: CA = TRUE</span>
          </label>
          {#if isCA}
            <input
              class="input mono"
              style="width: 110px;"
              bind:value={pathLenStr}
              placeholder="pathLen"
            />
          {/if}
        </div>
      {/if}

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

      <div class="field-group">
        <label class="field-label" for="g-enc-pass">{t("cert.gen.encryptKeyPass")}</label>
        <input
          id="g-enc-pass"
          class="input mono"
          type="password"
          bind:value={encryptKeyPass}
          placeholder={t("cert.gen.encryptKeyPassPlaceholder")}
        />
      </div>

      <button type="button" class="btn btn-primary" onclick={() => void runGenerate()} disabled={generating}>
        <Icon name="sparkles" size={15} />
        <span>
          {generating
            ? t("cert.working")
            : genMode === "selfSigned"
              ? t("cert.gen.btnSelfSigned")
              : t("cert.gen.btnCsr")}
        </span>
      </button>
    </div>
  </div>

  {#if error}
    <div class="alert alert-error">{error}</div>
  {/if}

  {#if outPrimaryPem}
    <div class="alert alert-success" style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
      <span>{outSummary}</span>
      <div class="row-actions">
        <button type="button" class="btn btn-sm" onclick={() => onInspectPem(outPrimaryPem)}>
          <Icon name="search" size={14} />
          <span>{t("cert.action.inspect")}</span>
        </button>
        {#if genMode === "selfSigned"}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => onSendToConvert(outPrimaryPem, encryptKeyPass ? "" : outPrivateKeyPem)}
          >
            <Icon name="file-swap" size={14} />
            <span>{t("cert.action.sendToConvert")}</span>
          </button>
          {#if isCA}
            <button type="button" class="btn btn-sm btn-primary" onclick={() => onSendAsCa(outPrimaryPem, outPrivateKeyPem)}>
              <Icon name="pen-tool" size={14} />
              <span>{t("cert.action.useAsCa")}</span>
            </button>
          {/if}
        {:else}
          <button type="button" class="btn btn-sm btn-primary" onclick={() => onSendCsrToSign(outPrimaryPem)}>
            <Icon name="pen-tool" size={14} />
            <span>{t("cert.action.signThisCsr")}</span>
          </button>
        {/if}
      </div>
    </div>

    <div class="split-grid">
      <div class="col-card">
        <div class="field-header">
          <span class="field-label">
            {genMode === "selfSigned" ? t("cert.certificate") : "CSR (PKCS#10)"} (PEM)
          </span>
          <div class="row-actions">
            <CopyButton text={outPrimaryPem} />
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => downloadText(outPrimaryPem, genMode === "selfSigned" ? "cert.crt" : "request.csr")}
            >
              <Icon name="download" size={14} />
              <span>{genMode === "selfSigned" ? "cert.crt" : "request.csr"}</span>
            </button>
          </div>
        </div>
        <textarea class="textarea mono out-ta" readonly value={outPrimaryPem}></textarea>
      </div>

      <div class="col-card">
        <div class="field-header">
          <span class="field-label">
            {t("cert.privateKey")} ({encryptKeyPass ? "Encrypted PKCS#8" : "PKCS#8"} PEM)
          </span>
          <div class="row-actions">
            <CopyButton text={outPrivateKeyPem} />
            <CopyButton text={outPublicKeyPem} label={t("cert.publicKey")} />
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => downloadText(outPrivateKeyPem, "private.key")}
            >
              <Icon name="download" size={14} />
              <span>private.key</span>
            </button>
          </div>
        </div>
        <textarea class="textarea mono out-ta" readonly value={outPrivateKeyPem}></textarea>
      </div>
    </div>
  {/if}
</div>

<style>
  .gen-wrap {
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

  @media (max-width: 640px) {
    .grid-2 {
      grid-template-columns: 1fr;
    }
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

  .tiny-ta {
    min-height: 82px;
    font-size: 12px;
  }

  .out-ta {
    min-height: 200px;
    font-size: 12px;
  }

  .row-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
  }
</style>

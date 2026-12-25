<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { encodePem } from "./asn1";
  import {
    createJksBytes,
    createPkcs12Der,
    createPkcs7Der,
    createPkcs7Pem,
    inspectCertificateData,
  } from "./containers";
  import { downloadBytes, downloadText } from "./download";
  import {
    encryptPkcs8PrivateKey,
    extractPkcs1FromPkcs8,
    extractSec1FromPkcs8,
    parsePrivateKeyInput,
    type ParsedPrivateKey,
  } from "./keys";
  import { checkKeyMatchesCertOrCsr, type ParsedCertificate } from "./x509";

  interface Props {
    sourceCertPem: string;
    sourceKeyPem: string;
    onInspectPem: (pem: string) => void;
  }

  let { sourceCertPem = $bindable(""), sourceKeyPem = $bindable(""), onInspectPem }: Props = $props();

  type SubMode = "format" | "keyCrypto" | "match";
  type TargetFormat = "pem" | "der" | "p7b-der" | "p7b-pem" | "p12" | "jks";

  let subMode = $state<SubMode>("format");

  // --- Format Conversion State ---
  let uploadedFileBytes = $state<Uint8Array | null>(null);
  let uploadedFileName = $state("");
  let sourcePassword = $state("");
  let sourceKeyPassword = $state("");
  let caChainPem = $state("");

  let targetFormat = $state<TargetFormat>("p12");
  let outputPassword = $state("");
  let outputKeyPassword = $state("");
  let friendlyAlias = $state("certificate");
  let includeKeyInPem = $state(true);

  let converting = $state(false);
  let convertError = $state("");
  let convertResultText = $state("");
  let convertResultBytes = $state<Uint8Array | null>(null);
  let convertResultFilename = $state("");
  let convertSummary = $state("");
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let keyFileInputEl = $state<HTMLInputElement | null>(null);

  // --- Key Crypto State ---
  let keyInputPem = $state("");
  let keyInputPass = $state("");
  let keyOp = $state<"encrypt" | "decrypt" | "pkcs1" | "sec1" | "pubkey">("encrypt");
  let keyNewPass = $state("");
  let keyCryptoError = $state("");
  let keyCryptoOutput = $state("");
  let keyCryptoSummary = $state("");
  let keyCryptoWorking = $state(false);

  // --- Match Check State ---
  let matchCertInput = $state("");
  let matchKeyInput = $state("");
  let matchKeyPass = $state("");
  let matchError = $state("");
  let matchResult = $state<Awaited<ReturnType<typeof checkKeyMatchesCertOrCsr>> | null>(null);

  async function handleSourceFile(files: FileList | null) {
    if (!files || files.length === 0) return;
    const f = files[0];
    uploadedFileBytes = new Uint8Array(await f.arrayBuffer());
    uploadedFileName = f.name;
    sourceCertPem = "";
  }

  async function handleKeyFile(files: FileList | null) {
    if (!files || files.length === 0) return;
    const f = files[0];
    sourceKeyPem = await f.text();
  }

  async function runConvert() {
    convertError = "";
    convertResultText = "";
    convertResultBytes = null;
    convertSummary = "";

    const primaryInput = uploadedFileBytes ?? sourceCertPem.trim();
    if (!primaryInput || (typeof primaryInput === "string" && !primaryInput)) {
      convertError = t("cert.convert.errNoSource");
      return;
    }

    converting = true;
    try {
      const inspected = await inspectCertificateData(
        primaryInput,
        sourcePassword !== "" ? sourcePassword : undefined,
        sourceKeyPassword !== "" ? sourceKeyPassword : undefined,
      );

      let certs: ParsedCertificate[] = [...inspected.certificates];
      let privKey: ParsedPrivateKey | undefined = inspected.privateKeys[0];

      // Optional separate private key input
      if (!privKey && sourceKeyPem.trim()) {
        privKey = await parsePrivateKeyInput(
          sourceKeyPem.trim(),
          sourceKeyPassword !== "" ? sourceKeyPassword : sourcePassword !== "" ? sourcePassword : undefined,
        );
      }

      // Optional CA chain input
      if (caChainPem.trim()) {
        const caInspected = await inspectCertificateData(caChainPem.trim());
        certs = [...certs, ...caInspected.certificates];
      }

      if (certs.length === 0 && !privKey) {
        throw new Error(t("cert.convert.errEmptySource"));
      }

      if (targetFormat === "pem") {
        const parts: string[] = certs.map((c) => c.pem);
        if (includeKeyInPem && privKey) {
          parts.push(privKey.pkcs8Pem);
        }
        convertResultText = parts.join("\n\n");
        convertResultFilename = "converted.pem";
        convertSummary = `PEM (${certs.length} cert${certs.length === 1 ? "" : "s"}${includeKeyInPem && privKey ? " + private key" : ""})`;
      } else if (targetFormat === "der") {
        if (certs.length > 0) {
          convertResultBytes = certs[0].der;
          convertResultFilename = "certificate.der";
          convertSummary = `DER X.509 Certificate (${certs[0].der.length} bytes)`;
        } else if (privKey) {
          convertResultBytes = privKey.pkcs8Der;
          convertResultFilename = "private.der";
          convertSummary = `DER PKCS#8 Private Key (${privKey.pkcs8Der.length} bytes)`;
        }
      } else if (targetFormat === "p7b-der") {
        const der = createPkcs7Der(certs);
        convertResultBytes = der;
        convertResultFilename = "bundle.p7b";
        convertSummary = `PKCS#7 DER (${certs.length} cert${certs.length === 1 ? "" : "s"}, ${der.length} bytes)`;
      } else if (targetFormat === "p7b-pem") {
        const pem = createPkcs7Pem(certs);
        convertResultText = pem;
        convertResultFilename = "bundle.p7b";
        convertSummary = `PKCS#7 PEM (${certs.length} cert${certs.length === 1 ? "" : "s"})`;
      } else if (targetFormat === "p12") {
        const der = await createPkcs12Der({
          certificates: certs,
          privateKey: privKey,
          password: outputPassword,
          friendlyName: friendlyAlias || "certificate",
        });
        convertResultBytes = der;
        convertResultFilename = `${friendlyAlias.trim() || "certificate"}.p12`;
        convertSummary = `PKCS#12 (.p12) PBES2 AES-256-CBC + HMAC-SHA256 (${certs.length} cert${certs.length === 1 ? "" : "s"}${privKey ? " + private key" : ""}, ${der.length} bytes)`;
      } else if (targetFormat === "jks") {
        if (!outputPassword) {
          throw new Error(t("cert.convert.errJksPassRequired"));
        }
        const jks = await createJksBytes({
          alias: friendlyAlias || "mykey",
          certificates: certs,
          privateKey: privKey,
          storePassword: outputPassword,
          keyPassword: outputKeyPassword || outputPassword,
        });
        convertResultBytes = jks;
        convertResultFilename = `${friendlyAlias.trim() || "keystore"}.jks`;
        convertSummary = `JKS v2 (${privKey ? "PrivateKeyEntry" : "TrustedCertificateEntry"}, ${certs.length} cert${certs.length === 1 ? "" : "s"}, ${jks.length} bytes)`;
      }
    } catch (err) {
      convertError = err instanceof Error ? err.message : String(err);
    } finally {
      converting = false;
    }
  }

  async function runKeyCrypto() {
    keyCryptoError = "";
    keyCryptoOutput = "";
    keyCryptoSummary = "";
    if (!keyInputPem.trim()) {
      keyCryptoError = t("cert.convert.errNoKey");
      return;
    }
    keyCryptoWorking = true;
    try {
      const parsed = await parsePrivateKeyInput(
        keyInputPem.trim(),
        keyInputPass !== "" ? keyInputPass : undefined,
      );
      if (keyOp === "encrypt") {
        if (!keyNewPass) throw new Error(t("cert.convert.errNewPassRequired"));
        const enc = await encryptPkcs8PrivateKey(parsed.pkcs8Der, keyNewPass);
        keyCryptoOutput = enc.pem;
        keyCryptoSummary = `${parsed.summary} → Encrypted PKCS#8 (PBES2 PBKDF2-SHA256 + AES-256-CBC)`;
      } else if (keyOp === "decrypt") {
        keyCryptoOutput = parsed.pkcs8Pem;
        keyCryptoSummary = `${parsed.summary} → Unencrypted PKCS#8 PEM`;
      } else if (keyOp === "pkcs1") {
        const pkcs1 = extractPkcs1FromPkcs8(parsed.pkcs8Der);
        keyCryptoOutput = encodePem("RSA PRIVATE KEY", pkcs1);
        keyCryptoSummary = `${parsed.summary} → PKCS#1 RSA PEM`;
      } else if (keyOp === "sec1") {
        const sec1 = extractSec1FromPkcs8(parsed.pkcs8Der);
        keyCryptoOutput = encodePem("EC PRIVATE KEY", sec1);
        keyCryptoSummary = `${parsed.summary} → SEC1 EC PEM`;
      } else if (keyOp === "pubkey") {
        keyCryptoOutput = parsed.publicKey.spkiPem;
        keyCryptoSummary = `${parsed.summary} → SPKI Public Key PEM (SHA-256: ${parsed.publicKey.fingerprintSha256.slice(0, 23)}...)`;
      }
    } catch (err) {
      keyCryptoError = err instanceof Error ? err.message : String(err);
    } finally {
      keyCryptoWorking = false;
    }
  }

  async function runMatchCheck() {
    matchError = "";
    matchResult = null;
    if (!matchCertInput.trim() || !matchKeyInput.trim()) {
      matchError = t("cert.match.errInputs");
      return;
    }
    try {
      matchResult = await checkKeyMatchesCertOrCsr(
        matchKeyInput.trim(),
        matchCertInput.trim(),
        matchKeyPass !== "" ? matchKeyPass : undefined,
      );
    } catch (err) {
      matchError = err instanceof Error ? err.message : String(err);
    }
  }
</script>

<div class="convert-wrap">
  <div class="toolbar">
    <div class="segmented">
      <button type="button" class:active={subMode === "format"} onclick={() => (subMode = "format")}>
        {t("cert.convert.modeFormat")}
      </button>
      <button type="button" class:active={subMode === "keyCrypto"} onclick={() => (subMode = "keyCrypto")}>
        {t("cert.convert.modeKeyCrypto")}
      </button>
      <button type="button" class:active={subMode === "match"} onclick={() => (subMode = "match")}>
        {t("cert.convert.modeMatch")}
      </button>
    </div>
  </div>

  {#if subMode === "format"}
    <div class="split-grid">
      <!-- Source column -->
      <div class="col-card">
        <div class="field-header">
          <span class="field-label">{t("cert.convert.sourceInput")}</span>
          <div class="row-actions">
            <input
              bind:this={fileInputEl}
              type="file"
              accept=".pem,.crt,.cer,.der,.p7b,.p7c,.p12,.pfx,.jks"
              style="display:none"
              onchange={(e) => void handleSourceFile(e.currentTarget.files)}
            />
            <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
              <Icon name="upload" size={14} />
              <span>{t("cert.inspect.uploadFile")}</span>
            </button>
            {#if uploadedFileName}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => {
                  uploadedFileBytes = null;
                  uploadedFileName = "";
                  if (fileInputEl) fileInputEl.value = "";
                }}
              >
                <Icon name="x" size={14} />
              </button>
            {/if}
          </div>
        </div>

        {#if uploadedFileName}
          <div class="file-pill">
            <Icon name="file" size={15} />
            <span class="mono">{uploadedFileName}</span>
            <span class="muted">({uploadedFileBytes?.length ?? 0} bytes)</span>
          </div>
        {:else}
          <textarea
            class="textarea mono small-ta"
            bind:value={sourceCertPem}
            placeholder={t("cert.convert.sourcePlaceholder")}
            spellcheck="false"
          ></textarea>
        {/if}

        <div class="field-row">
          <div class="field-group" style="flex:1;">
            <label class="field-label" for="conv-src-pass">{t("cert.convert.sourcePassword")}</label>
            <input
              id="conv-src-pass"
              class="input mono"
              type="password"
              bind:value={sourcePassword}
              placeholder={t("cert.convert.sourcePassPlaceholder")}
            />
          </div>
          <div class="field-group" style="flex:1;">
            <label class="field-label" for="conv-src-kpass">{t("cert.keyPasswordOptional")}</label>
            <input
              id="conv-src-kpass"
              class="input mono"
              type="password"
              bind:value={sourceKeyPassword}
              placeholder={t("cert.keyPasswordPlaceholder")}
            />
          </div>
        </div>

        <div class="field-group">
          <div class="field-header">
            <label class="field-label" for="conv-key-pem">{t("cert.convert.optionalKey")}</label>
            <input
              bind:this={keyFileInputEl}
              type="file"
              accept=".key,.pem"
              style="display:none"
              onchange={(e) => void handleKeyFile(e.currentTarget.files)}
            />
            <button type="button" class="btn btn-sm btn-ghost" onclick={() => keyFileInputEl?.click()}>
              <Icon name="upload" size={13} />
              <span>.key</span>
            </button>
          </div>
          <textarea
            id="conv-key-pem"
            class="textarea mono tiny-ta"
            bind:value={sourceKeyPem}
            placeholder="-----BEGIN PRIVATE KEY----- (optional, for bundling PKCS#12 / JKS)"
            spellcheck="false"
          ></textarea>
        </div>

        <div class="field-group">
          <label class="field-label" for="conv-ca-pem">{t("cert.convert.optionalCaChain")}</label>
          <textarea
            id="conv-ca-pem"
            class="textarea mono tiny-ta"
            bind:value={caChainPem}
            placeholder="-----BEGIN CERTIFICATE----- (optional intermediate / root CA chain)"
            spellcheck="false"
          ></textarea>
        </div>
      </div>

      <!-- Target column -->
      <div class="col-card">
        <div class="field-group">
          <label class="field-label" for="conv-target">{t("cert.convert.targetFormat")}</label>
          <select id="conv-target" class="select" bind:value={targetFormat}>
            <option value="pem">PEM (.pem / .crt — Base64 Text)</option>
            <option value="der">DER (.der / .cer — Binary X.509)</option>
            <option value="p7b-der">PKCS#7 DER (.p7b — Cert Chain Binary)</option>
            <option value="p7b-pem">PKCS#7 PEM (.p7b — Cert Chain Text)</option>
            <option value="p12">PKCS#12 (.p12 / .pfx — Cert + Key Bundle)</option>
            <option value="jks">Java KeyStore (.jks v2)</option>
          </select>
        </div>

        {#if targetFormat === "pem"}
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={includeKeyInPem} />
            <span>{t("cert.convert.includeKeyInPem")}</span>
          </label>
        {/if}

        {#if targetFormat === "p12" || targetFormat === "jks"}
          <div class="field-group">
            <label class="field-label" for="conv-alias">
              {targetFormat === "jks" ? "JKS Alias" : t("cert.convert.friendlyName")}
            </label>
            <input id="conv-alias" class="input mono" bind:value={friendlyAlias} placeholder="certificate" />
          </div>
          <div class="field-row">
            <div class="field-group" style="flex:1;">
              <label class="field-label" for="conv-out-pass">{t("cert.convert.outputPassword")}</label>
              <input
                id="conv-out-pass"
                class="input mono"
                type="password"
                bind:value={outputPassword}
                placeholder={targetFormat === "jks" ? t("cert.convert.jksPassPlaceholder") : t("cert.convert.p12PassPlaceholder")}
              />
            </div>
            {#if targetFormat === "jks"}
              <div class="field-group" style="flex:1;">
                <label class="field-label" for="conv-out-kpass">{t("cert.keyPasswordOptional")}</label>
                <input
                  id="conv-out-kpass"
                  class="input mono"
                  type="password"
                  bind:value={outputKeyPassword}
                  placeholder={t("cert.keyPasswordPlaceholder")}
                />
              </div>
            {/if}
          </div>
        {/if}

        <button type="button" class="btn btn-primary" onclick={() => void runConvert()} disabled={converting}>
          <Icon name="file-swap" size={15} />
          <span>{converting ? t("cert.working") : t("cert.convert.run")}</span>
        </button>

        {#if convertError}
          <div class="alert alert-error">{convertError}</div>
        {/if}

        {#if convertSummary}
          <div class="alert alert-success">{convertSummary}</div>
        {/if}

        {#if convertResultText}
          <div class="field-group">
            <div class="field-header">
              <span class="field-label">{t("cert.output")}</span>
              <div class="row-actions">
                <CopyButton text={convertResultText} />
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => downloadText(convertResultText, convertResultFilename)}
                >
                  <Icon name="download" size={14} />
                  <span>{convertResultFilename}</span>
                </button>
                <button type="button" class="btn btn-sm" onclick={() => onInspectPem(convertResultText)}>
                  <Icon name="search" size={14} />
                  <span>{t("cert.action.inspect")}</span>
                </button>
              </div>
            </div>
            <textarea class="textarea mono small-ta" readonly value={convertResultText}></textarea>
          </div>
        {:else if convertResultBytes}
          <div class="binary-out-box">
            <div class="mono">{convertResultFilename} ({convertResultBytes.length} bytes)</div>
            <button
              type="button"
              class="btn btn-primary"
              onclick={() => downloadBytes(convertResultBytes!, convertResultFilename)}
            >
              <Icon name="download" size={15} />
              <span>{t("cert.download")} {convertResultFilename}</span>
            </button>
          </div>
        {/if}
      </div>
    </div>
  {:else if subMode === "keyCrypto"}
    <div class="split-grid">
      <div class="col-card">
        <div class="field-group">
          <label class="field-label" for="kc-in">{t("cert.privateKey")}</label>
          <textarea
            id="kc-in"
            class="textarea mono small-ta"
            bind:value={keyInputPem}
            placeholder="-----BEGIN PRIVATE KEY----- / ENCRYPTED PRIVATE KEY / RSA PRIVATE KEY / EC PRIVATE KEY"
            spellcheck="false"
          ></textarea>
        </div>
        <div class="field-group">
          <label class="field-label" for="kc-in-pass">{t("cert.convert.currentKeyPass")}</label>
          <input
            id="kc-in-pass"
            class="input mono"
            type="password"
            bind:value={keyInputPass}
            placeholder={t("cert.convert.currentKeyPassPlaceholder")}
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="kc-op">{t("cert.convert.keyOperation")}</label>
          <select id="kc-op" class="select" bind:value={keyOp}>
            <option value="encrypt">{t("cert.convert.opEncrypt")}</option>
            <option value="decrypt">{t("cert.convert.opDecrypt")}</option>
            <option value="pkcs1">{t("cert.convert.opPkcs1")}</option>
            <option value="sec1">{t("cert.convert.opSec1")}</option>
            <option value="pubkey">{t("cert.convert.opPubkey")}</option>
          </select>
        </div>
        {#if keyOp === "encrypt"}
          <div class="field-group">
            <label class="field-label" for="kc-new-pass">{t("cert.convert.newKeyPass")}</label>
            <input
              id="kc-new-pass"
              class="input mono"
              type="password"
              bind:value={keyNewPass}
              placeholder={t("cert.convert.newKeyPassPlaceholder")}
            />
          </div>
        {/if}
        <button type="button" class="btn btn-primary" onclick={() => void runKeyCrypto()} disabled={keyCryptoWorking}>
          <Icon name={keyOp === "encrypt" ? "lock" : "unlock"} size={15} />
          <span>{t("cert.convert.execute")}</span>
        </button>
        {#if keyCryptoError}
          <div class="alert alert-error">{keyCryptoError}</div>
        {/if}
      </div>

      <div class="col-card">
        <div class="field-header">
          <span class="field-label">{t("cert.output")}</span>
          {#if keyCryptoOutput}
            <div class="row-actions">
              <CopyButton text={keyCryptoOutput} />
              <button
                type="button"
                class="btn btn-sm"
                onclick={() =>
                  downloadText(keyCryptoOutput, keyOp === "pubkey" ? "public.pem" : "private.key")}
              >
                <Icon name="download" size={14} />
                <span>{t("cert.download")}</span>
              </button>
            </div>
          {/if}
        </div>
        {#if keyCryptoSummary}
          <div class="alert alert-success" style="margin-top: 0;">{keyCryptoSummary}</div>
        {/if}
        <textarea class="textarea mono" readonly value={keyCryptoOutput} placeholder="..."></textarea>
      </div>
    </div>
  {:else}
    <!-- Match Check -->
    <div class="split-grid">
      <div class="col-card">
        <div class="field-group">
          <label class="field-label" for="m-cert">{t("cert.match.certOrCsr")}</label>
          <textarea
            id="m-cert"
            class="textarea mono small-ta"
            bind:value={matchCertInput}
            placeholder="-----BEGIN CERTIFICATE----- or -----BEGIN CERTIFICATE REQUEST-----"
            spellcheck="false"
          ></textarea>
        </div>
      </div>
      <div class="col-card">
        <div class="field-group">
          <label class="field-label" for="m-key">{t("cert.privateKey")}</label>
          <textarea
            id="m-key"
            class="textarea mono small-ta"
            bind:value={matchKeyInput}
            placeholder="-----BEGIN PRIVATE KEY-----"
            spellcheck="false"
          ></textarea>
        </div>
        <div class="field-group">
          <label class="field-label" for="m-kpass">{t("cert.convert.currentKeyPass")}</label>
          <input id="m-kpass" class="input mono" type="password" bind:value={matchKeyPass} />
        </div>
      </div>
    </div>
    <div>
      <button type="button" class="btn btn-primary" onclick={() => void runMatchCheck()}>
        <Icon name="check-circle" size={15} />
        <span>{t("cert.match.verify")}</span>
      </button>
    </div>
    {#if matchError}
      <div class="alert alert-error">{matchError}</div>
    {/if}
    {#if matchResult}
      <div class="alert {matchResult.matches ? 'alert-success' : 'alert-error'}">
        <strong>{matchResult.matches ? t("cert.match.yes") : t("cert.match.no")}</strong>
      </div>
      <table class="kv-table">
        <tbody>
          <tr>
            <th style="width: 180px;">{matchResult.targetType === "csr" ? "CSR" : t("cert.certificate")}</th>
            <td class="mono">{matchResult.targetSummary}</td>
          </tr>
          <tr>
            <th>{t("cert.match.targetFp")}</th>
            <td class="mono">{matchResult.targetFingerprint}</td>
          </tr>
          <tr>
            <th>{t("cert.privateKey")}</th>
            <td class="mono">{matchResult.keySummary}</td>
          </tr>
          <tr>
            <th>{t("cert.match.keyFp")}</th>
            <td class="mono">{matchResult.keyFingerprint}</td>
          </tr>
        </tbody>
      </table>
    {/if}
  {/if}
</div>

<style>
  .convert-wrap {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .col-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    background: var(--bg);
  }

  .field-row {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }

  .row-actions {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .small-ta {
    min-height: 140px;
    font-size: 12px;
  }

  .tiny-ta {
    min-height: 82px;
    font-size: 12px;
  }

  .file-pill {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 13px;
  }

  .muted {
    color: var(--text-muted);
    font-size: 12px;
  }

  .binary-out-box {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    padding: 16px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }
</style>

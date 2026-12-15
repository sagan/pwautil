<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import BinaryInput, { type FileValue } from "./BinaryInput.svelte";
  import { readQueryEnum, readQueryNumEnum, syncCryptoUrl } from "./url-state";
  import {
    computePublicKeyFingerprint,
    derivePublicKeyFromPrivateKey,
    generateAsymmetricKeyPair,
    parsePrivateKey,
    parsePublicKey,
    rsaDecrypt,
    rsaEncrypt,
    signData,
    verifySignature,
    type AsymmetricAlgorithm,
    type DerivedPublicKey,
    type GeneratedKeyPair,
    type HashAlgorithm,
    type PublicKeyFingerprintResult,
    type PublicKeyFormat,
    type RsaEncryptScheme,
    type RsaKeySize,
    type RsaOaepHashAlgorithm,
    type RsaSignScheme,
  } from "./asymmetric";
  import {
    decodeData,
    downloadBytes,
    downloadText,
    encodeData,
    formatByteSize,
    type BinaryOutputFormat,
    type InputFormat,
    type TextDataFormat,
  } from "./bytes";

  const initSp = router.getQueryParams();
  let subTab = $state<"keygen" | "derive" | "fingerprint" | "sign" | "verify" | "crypto">(
    readQueryEnum(initSp, "sub", ["keygen", "derive", "fingerprint", "sign", "verify", "crypto"] as const, "keygen"),
  );

  // --- Keygen state ---
  let genAlgorithm = $state<AsymmetricAlgorithm>(readQueryEnum(initSp, "alg", ["RSA", "Ed25519"] as const, "RSA"));
  let genRsaSize = $state<RsaKeySize>(readQueryNumEnum(initSp, "bits", [2048, 3072, 4096] as const, 2048));
  let genBusy = $state(false);
  let genError = $state("");
  let generated = $state<GeneratedKeyPair | null>(null);
  let genPubViewFormat = $state<PublicKeyFormat>(readQueryEnum(initSp, "pubFmt", ["PEM", "SSH", "PGP"] as const, "PEM"));

  let displayedGeneratedPub = $derived.by(() => {
    if (!generated) return "";
    if (genPubViewFormat === "SSH") return generated.publicKeySsh;
    if (genPubViewFormat === "PGP") return generated.publicKeyPgp;
    return generated.publicKeyPem;
  });

  // --- Derive Public Key state ---
  let derivePrivateKey = $state("");
  let derivePubViewFormat = $state<PublicKeyFormat>(
    readQueryEnum(initSp, "pubFmt", ["PEM", "SSH", "PGP"] as const, "PEM"),
  );
  let derivedPub = $state<DerivedPublicKey | null>(null);
  let deriveError = $state("");
  let deriveBusy = $state(false);
  let derivePrivKeyFileEl = $state<HTMLInputElement | null>(null);

  let detectedDerivePrivKey = $derived.by(() => {
    if (!derivePrivateKey.trim()) return null;
    try {
      return { ok: true as const, info: parsePrivateKey(derivePrivateKey) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });

  let displayedDerivedPub = $derived.by(() => {
    if (!derivedPub) return "";
    if (derivePubViewFormat === "SSH") return derivedPub.publicKeySsh;
    if (derivePubViewFormat === "PGP") return derivedPub.publicKeyPgp;
    return derivedPub.publicKeyPem;
  });

  // --- Public Key Fingerprint state ---
  let fpInput = $state("");
  let fpResult = $state<PublicKeyFingerprintResult | null>(null);
  let fpError = $state("");
  let fpFileEl = $state<HTMLInputElement | null>(null);

  // Live fingerprint for keygen / derive public key preview
  let genPubFp = $state<PublicKeyFingerprintResult | null>(null);
  let derivedPubFp = $state<PublicKeyFingerprintResult | null>(null);

  $effect(() => {
    const key = displayedGeneratedPub;
    let cancelled = false;
    if (!key) {
      genPubFp = null;
      return;
    }
    computePublicKeyFingerprint(key)
      .then((res) => {
        if (!cancelled) genPubFp = res;
      })
      .catch(() => {
        if (!cancelled) genPubFp = null;
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const key = displayedDerivedPub;
    let cancelled = false;
    if (!key) {
      derivedPubFp = null;
      return;
    }
    computePublicKeyFingerprint(key)
      .then((res) => {
        if (!cancelled) derivedPubFp = res;
      })
      .catch(() => {
        if (!cancelled) derivedPubFp = null;
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const raw = fpInput;
    let cancelled = false;
    if (!raw.trim()) {
      fpResult = null;
      fpError = "";
      return;
    }
    computePublicKeyFingerprint(raw)
      .then((res) => {
        if (!cancelled) {
          fpResult = res;
          fpError = "";
        }
      })
      .catch((e) => {
        if (!cancelled) {
          fpResult = null;
          fpError = e instanceof Error ? e.message : String(e);
        }
      });
    return () => {
      cancelled = true;
    };
  });

  function formatInlineFp(fp: PublicKeyFingerprintResult | null): string {
    if (!fp) return "";
    if (fp.format === "SSH" && fp.sshSha256) return fp.sshSha256;
    if (fp.format === "PGP" && fp.pgpKeys?.[0]) return fp.pgpKeys[0].fingerprintFormatted;
    if (fp.format === "PEM" && fp.spkiSha256Base64) return fp.spkiSha256Base64;
    return "";
  }

  // --- Sign state ---
  let signPrivateKey = $state("");
  let signRsaScheme = $state<RsaSignScheme>(
    readQueryEnum(initSp, "rsaScheme", ["RSASSA-PKCS1-v1_5", "RSA-PSS"] as const, "RSASSA-PKCS1-v1_5"),
  );
  let signHash = $state<HashAlgorithm>(readQueryEnum(initSp, "hash", ["SHA-256", "SHA-384", "SHA-512"] as const, "SHA-256"));
  let signMsgFormat = $state<InputFormat>("text");
  let signMsgText = $state("");
  let signMsgFile = $state<FileValue | null>(null);
  let signOutFormat = $state<BinaryOutputFormat>("base64");
  let signResultBytes = $state<Uint8Array<ArrayBuffer> | null>(null);
  let signError = $state("");
  let signBusy = $state(false);
  let privKeyFileEl = $state<HTMLInputElement | null>(null);

  let detectedPrivKey = $derived.by(() => {
    if (!signPrivateKey.trim()) return null;
    try {
      return { ok: true as const, info: parsePrivateKey(signPrivateKey) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });

  let signResultText = $derived(signResultBytes ? encodeData(signResultBytes, signOutFormat) : "");

  // --- Verify state ---
  let verifyPublicKey = $state("");
  let verifyRsaScheme = $state<RsaSignScheme>(
    readQueryEnum(initSp, "rsaScheme", ["RSASSA-PKCS1-v1_5", "RSA-PSS"] as const, "RSASSA-PKCS1-v1_5"),
  );
  let verifyHash = $state<HashAlgorithm>(
    readQueryEnum(initSp, "hash", ["SHA-256", "SHA-384", "SHA-512"] as const, "SHA-256"),
  );
  let verifyMsgFormat = $state<InputFormat>("text");
  let verifyMsgText = $state("");
  let verifyMsgFile = $state<FileValue | null>(null);
  let verifySigFormat = $state<InputFormat>("base64");
  let verifySigText = $state("");
  let verifySigFile = $state<FileValue | null>(null);
  let verifyResult = $state<{ valid: boolean; detail: string } | null>(null);
  let verifyError = $state("");
  let verifyBusy = $state(false);
  let pubKeyFileEl = $state<HTMLInputElement | null>(null);

  let detectedPubKey = $derived.by(() => {
    if (!verifyPublicKey.trim()) return null;
    try {
      return { ok: true as const, info: parsePublicKey(verifyPublicKey) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // --- RSA Encrypt / Decrypt state ---
  let rsaOp = $state<"encrypt" | "decrypt">(readQueryEnum(initSp, "op", ["encrypt", "decrypt"] as const, "encrypt"));
  let rsaEncScheme = $state<RsaEncryptScheme>(
    readQueryEnum(initSp, "encScheme", ["RSA-OAEP", "RSAES-PKCS1-v1_5"] as const, "RSA-OAEP"),
  );
  let rsaOaepHash = $state<RsaOaepHashAlgorithm>(
    readQueryEnum(initSp, "oaepHash", ["SHA-1", "SHA-256", "SHA-384", "SHA-512"] as const, "SHA-256"),
  );

  $effect(() => {
    const p: Record<string, string | number | boolean | undefined> = {
      sub: subTab !== "keygen" ? subTab : undefined,
    };
    if (subTab === "keygen") {
      if (genAlgorithm !== "RSA") p.alg = genAlgorithm;
      if (genAlgorithm === "RSA" && genRsaSize !== 2048) p.bits = genRsaSize;
      if (genPubViewFormat !== "PEM") p.pubFmt = genPubViewFormat;
    } else if (subTab === "derive") {
      if (derivePubViewFormat !== "PEM") p.pubFmt = derivePubViewFormat;
    } else if (subTab === "sign") {
      if (signRsaScheme !== "RSASSA-PKCS1-v1_5") p.rsaScheme = signRsaScheme;
      if (signHash !== "SHA-256") p.hash = signHash;
    } else if (subTab === "verify") {
      if (verifyRsaScheme !== "RSASSA-PKCS1-v1_5") p.rsaScheme = verifyRsaScheme;
      if (verifyHash !== "SHA-256") p.hash = verifyHash;
    } else if (subTab === "crypto") {
      if (rsaOp !== "encrypt") p.op = rsaOp;
      if (rsaEncScheme !== "RSA-OAEP") p.encScheme = rsaEncScheme;
      if (rsaEncScheme === "RSA-OAEP" && rsaOaepHash !== "SHA-256") p.oaepHash = rsaOaepHash;
    }
    syncCryptoUrl("asymmetric", p);
  });
  let rsaPublicKey = $state("");
  let rsaPrivateKey = $state("");
  let rsaDataFormat = $state<InputFormat>("text");
  let rsaDataText = $state("");
  let rsaDataFile = $state<FileValue | null>(null);
  let rsaEncOutFormat = $state<BinaryOutputFormat>("base64");
  let rsaDecOutFormat = $state<TextDataFormat>("text");
  let rsaResultBytes = $state<Uint8Array<ArrayBuffer> | null>(null);
  let rsaError = $state("");
  let rsaBusy = $state(false);
  let rsaPubKeyFileEl = $state<HTMLInputElement | null>(null);
  let rsaPrivKeyFileEl = $state<HTMLInputElement | null>(null);

  let detectedRsaPubKey = $derived.by(() => {
    if (!rsaPublicKey.trim()) return null;
    try {
      return { ok: true as const, info: parsePublicKey(rsaPublicKey) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });

  let detectedRsaPrivKey = $derived.by(() => {
    if (!rsaPrivateKey.trim()) return null;
    try {
      return { ok: true as const, info: parsePrivateKey(rsaPrivateKey) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });

  let rsaResultText = $derived.by(() => {
    if (!rsaResultBytes) return "";
    return rsaOp === "encrypt"
      ? encodeData(rsaResultBytes, rsaEncOutFormat)
      : encodeData(rsaResultBytes, rsaDecOutFormat);
  });

  function resolveBytes(fmt: InputFormat, text: string, file: FileValue | null): Uint8Array<ArrayBuffer> {
    if (fmt === "file") {
      if (!file) throw new Error(t("crypto.err.noFile"));
      return file.bytes;
    }
    return decodeData(text, fmt);
  }

  async function handleGenerate() {
    genBusy = true;
    genError = "";
    try {
      generated = await generateAsymmetricKeyPair(genAlgorithm, genRsaSize);
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.asym.keygen")} (${generated.detail})`,
        inputPreview: generated.detail,
        outputPreview: generated.publicKeySsh.slice(0, 120),
        params: { tab: "asymmetric" },
      });
    } catch (e) {
      genError = e instanceof Error ? e.message : String(e);
    } finally {
      genBusy = false;
    }
  }

  function sendPrivToSign() {
    if (!generated) return;
    signPrivateKey = generated.privateKeyPem;
    subTab = "sign";
  }

  function sendPubToVerify() {
    if (!generated) return;
    verifyPublicKey = displayedGeneratedPub;
    subTab = "verify";
  }

  function sendPubToEncrypt() {
    if (!generated || generated.algorithm !== "RSA") return;
    rsaPublicKey = displayedGeneratedPub;
    rsaOp = "encrypt";
    rsaResultBytes = null;
    rsaError = "";
    subTab = "crypto";
  }

  function sendPrivToDecrypt() {
    if (!generated || generated.algorithm !== "RSA") return;
    rsaPrivateKey = generated.privateKeyPem;
    rsaOp = "decrypt";
    if (rsaDataFormat === "text") rsaDataFormat = "base64";
    rsaResultBytes = null;
    rsaError = "";
    subTab = "crypto";
  }

  async function handleRsaCrypto() {
    rsaBusy = true;
    rsaError = "";
    rsaResultBytes = null;
    try {
      const data = resolveBytes(rsaDataFormat, rsaDataText, rsaDataFile);
      const opts = { scheme: rsaEncScheme, hash: rsaOaepHash };
      if (rsaOp === "encrypt") {
        const { ciphertext, keyInfo } = await rsaEncrypt(rsaPublicKey, data, opts);
        rsaResultBytes = ciphertext;
        historyStore.recordDebounced("cryptography", {
          summary: `RSA ${t("crypto.aes.encrypt")} (${rsaEncScheme} · ${keyInfo.detail})`,
          inputPreview:
            rsaDataFormat === "file" && rsaDataFile
              ? `${rsaDataFile.name} (${formatByteSize(rsaDataFile.size)})`
              : rsaDataText.slice(0, 120),
          outputPreview: encodeData(ciphertext, rsaEncOutFormat).slice(0, 120),
          params: { tab: "asymmetric" },
        });
      } else {
        const { plaintext, keyInfo } = await rsaDecrypt(rsaPrivateKey, data, opts);
        rsaResultBytes = plaintext;
        historyStore.recordDebounced("cryptography", {
          summary: `RSA ${t("crypto.aes.decrypt")} (${rsaEncScheme} · ${keyInfo.detail})`,
          inputPreview:
            rsaDataFormat === "file" && rsaDataFile
              ? `${rsaDataFile.name} (${formatByteSize(rsaDataFile.size)})`
              : rsaDataText.slice(0, 120),
          outputPreview: encodeData(plaintext, rsaDecOutFormat).slice(0, 120),
          params: { tab: "asymmetric" },
        });
      }
    } catch (e) {
      rsaError = e instanceof Error ? e.message : String(e);
    } finally {
      rsaBusy = false;
    }
  }

  function swapRsaOperation() {
    if (!rsaResultBytes) return;
    if (rsaOp === "encrypt") {
      if (generated && generated.algorithm === "RSA" && !rsaPrivateKey.trim()) {
        rsaPrivateKey = generated.privateKeyPem;
      }
      rsaOp = "decrypt";
      rsaDataFormat = rsaEncOutFormat;
      rsaDataFile = null;
      rsaDataText = encodeData(rsaResultBytes, rsaEncOutFormat);
      rsaResultBytes = null;
      rsaError = "";
    } else {
      if (generated && generated.algorithm === "RSA" && !rsaPublicKey.trim()) {
        rsaPublicKey = displayedGeneratedPub;
      }
      rsaOp = "encrypt";
      rsaDataFormat = rsaDecOutFormat;
      rsaDataFile = null;
      rsaDataText = encodeData(rsaResultBytes, rsaDecOutFormat);
      rsaResultBytes = null;
      rsaError = "";
    }
  }

  async function handleSign() {
    signBusy = true;
    signError = "";
    signResultBytes = null;
    try {
      const msg = resolveBytes(signMsgFormat, signMsgText, signMsgFile);
      const { signature, keyInfo } = await signData(signPrivateKey, msg, {
        rsaScheme: signRsaScheme,
        hash: signHash,
      });
      signResultBytes = signature;
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.asym.sign")} (${keyInfo.algorithm})`,
        inputPreview:
          signMsgFormat === "file" && signMsgFile
            ? `${signMsgFile.name} (${formatByteSize(signMsgFile.size)})`
            : signMsgText.slice(0, 120),
        outputPreview: encodeData(signature, signOutFormat).slice(0, 120),
        params: { tab: "asymmetric" },
      });
    } catch (e) {
      signError = e instanceof Error ? e.message : String(e);
    } finally {
      signBusy = false;
    }
  }

  function sendSignToVerify() {
    if (!signResultBytes) return;
    if (generated) {
      verifyPublicKey = displayedGeneratedPub;
    }
    verifyRsaScheme = signRsaScheme;
    verifyHash = signHash;
    verifyMsgFormat = signMsgFormat;
    verifyMsgText = signMsgText;
    verifyMsgFile = signMsgFile;
    verifySigFormat = signOutFormat;
    verifySigText = signResultText;
    verifySigFile = null;
    verifyResult = null;
    verifyError = "";
    subTab = "verify";
  }

  async function handleVerify() {
    verifyBusy = true;
    verifyError = "";
    verifyResult = null;
    try {
      const msg = resolveBytes(verifyMsgFormat, verifyMsgText, verifyMsgFile);
      const sig = resolveBytes(verifySigFormat, verifySigText, verifySigFile);
      const { valid, keyInfo } = await verifySignature(verifyPublicKey, msg, sig, {
        rsaScheme: verifyRsaScheme,
        hash: verifyHash,
      });
      verifyResult = { valid, detail: keyInfo.detail };
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.asym.verify")} (${keyInfo.detail}): ${valid ? t("common.valid") : t("common.invalid")}`,
        inputPreview: verifyPublicKey.trim().slice(0, 80),
        outputPreview: valid ? t("crypto.asym.sigValid") : t("crypto.asym.sigInvalid"),
        params: { tab: "asymmetric" },
      });
    } catch (e) {
      verifyError = e instanceof Error ? e.message : String(e);
    } finally {
      verifyBusy = false;
    }
  }

  async function loadTextFile(file: File | undefined, cb: (content: string) => void) {
    if (!file) return;
    const text = await file.text();
    cb(text);
  }

  function downloadGenPublic() {
    if (!generated) return;
    const ext = genPubViewFormat === "SSH" ? "pub" : genPubViewFormat === "PGP" ? "asc" : "pem";
    downloadText(displayedGeneratedPub, `${generated.algorithm.toLowerCase()}-public.${ext}`);
  }

  async function handleDerivePublicKey() {
    deriveBusy = true;
    deriveError = "";
    derivedPub = null;
    try {
      derivedPub = await derivePublicKeyFromPrivateKey(derivePrivateKey);
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.asym.derive")} (${derivedPub.detail})`,
        inputPreview: derivedPub.detail,
        outputPreview: derivedPub.publicKeySsh.slice(0, 120),
        params: { tab: "asymmetric" },
      });
    } catch (e) {
      deriveError = e instanceof Error ? e.message : String(e);
    } finally {
      deriveBusy = false;
    }
  }

  function downloadDerivedPublic() {
    if (!derivedPub) return;
    const ext = derivePubViewFormat === "SSH" ? "pub" : derivePubViewFormat === "PGP" ? "asc" : "pem";
    downloadText(displayedDerivedPub, `${derivedPub.algorithm.toLowerCase()}-public.${ext}`);
  }

  function sendDerivedPubToVerify() {
    if (!derivedPub) return;
    verifyPublicKey = displayedDerivedPub;
    subTab = "verify";
  }

  function sendDerivedPubToEncrypt() {
    if (!derivedPub || derivedPub.algorithm !== "RSA") return;
    rsaPublicKey = displayedDerivedPub;
    rsaOp = "encrypt";
    rsaResultBytes = null;
    rsaError = "";
    subTab = "crypto";
  }
</script>

<div class="crypto-section">
  <div class="toolbar">
    <div class="segmented">
      <button type="button" class:active={subTab === "keygen"} onclick={() => (subTab = "keygen")}>
        <Icon name="key" size={14} />
        <span>{t("crypto.asym.keygen")}</span>
      </button>
      <button type="button" class:active={subTab === "derive"} onclick={() => (subTab = "derive")}>
        <Icon name="arrow-right" size={14} />
        <span>{t("crypto.asym.derive")}</span>
      </button>
      <button type="button" class:active={subTab === "fingerprint"} onclick={() => (subTab = "fingerprint")}>
        <Icon name="search" size={14} />
        <span>{t("crypto.asym.fingerprint")}</span>
      </button>
      <button type="button" class:active={subTab === "sign"} onclick={() => (subTab = "sign")}>
        <Icon name="pencil" size={14} />
        <span>{t("crypto.asym.sign")}</span>
      </button>
      <button type="button" class:active={subTab === "verify"} onclick={() => (subTab = "verify")}>
        <Icon name="shield" size={14} />
        <span>{t("crypto.asym.verify")}</span>
      </button>
      <button type="button" class:active={subTab === "crypto"} onclick={() => (subTab = "crypto")}>
        <Icon name="lock" size={14} />
        <span>{t("crypto.asym.crypto")}</span>
      </button>
    </div>
  </div>

  {#if subTab === "keygen"}
    <div class="toolbar">
      <div class="segmented">
        <button type="button" class:active={genAlgorithm === "RSA"} onclick={() => (genAlgorithm = "RSA")}>
          RSA
        </button>
        <button type="button" class:active={genAlgorithm === "Ed25519"} onclick={() => (genAlgorithm = "Ed25519")}>
          Ed25519
        </button>
      </div>

      {#if genAlgorithm === "RSA"}
        <label class="inline-opt">
          <span>{t("crypto.asym.keySize")}</span>
          <select class="select opt-select" bind:value={genRsaSize}>
            <option value={2048}>2048 bit</option>
            <option value={3072}>3072 bit</option>
            <option value={4096}>4096 bit</option>
          </select>
        </label>
      {/if}

      <button type="button" class="btn btn-primary" onclick={handleGenerate} disabled={genBusy}>
        <Icon name="sparkles" size={14} />
        <span>{genBusy ? t("crypto.asym.generating") : t("crypto.asym.generatePair")}</span>
      </button>
    </div>

    {#if genError}
      <div class="alert alert-error mono">{genError}</div>
    {/if}

    {#if generated}
      <div class="split-grid">
        <div class="field-group">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.privateKey")}</span>
              <span class="badge">PEM (PKCS#8)</span>
            </div>
            <div class="hdr-right">
              <CopyButton text={generated.privateKeyPem} />
              <button
                type="button"
                class="btn btn-sm"
                onclick={() =>
                  downloadText(generated!.privateKeyPem, `${generated!.algorithm.toLowerCase()}-private.pem`)}
              >
                <Icon name="download" size={13} />
              </button>
              <button type="button" class="btn btn-sm" onclick={sendPrivToSign}>
                {t("crypto.asym.useToSign")}
              </button>
              {#if generated.algorithm === "RSA"}
                <button type="button" class="btn btn-sm" onclick={sendPrivToDecrypt}>
                  {t("crypto.asym.useToDecrypt")}
                </button>
              {/if}
            </div>
          </div>
          <textarea class="textarea mono key-area" readonly value={generated.privateKeyPem}></textarea>
        </div>

        <div class="field-group">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.publicKey")}</span>
              <div class="segmented mini-seg">
                {#each ["PEM", "SSH", "PGP"] as fmt (fmt)}
                  <button
                    type="button"
                    class:active={genPubViewFormat === fmt}
                    onclick={() => (genPubViewFormat = fmt as PublicKeyFormat)}
                  >
                    {fmt}
                  </button>
                {/each}
              </div>
            </div>
            <div class="hdr-right">
              <CopyButton text={displayedGeneratedPub} />
              <button type="button" class="btn btn-sm" onclick={downloadGenPublic}>
                <Icon name="download" size={13} />
              </button>
              <button type="button" class="btn btn-sm" onclick={sendPubToVerify}>
                {t("crypto.asym.useToVerify")}
              </button>
              {#if generated.algorithm === "RSA"}
                <button type="button" class="btn btn-sm" onclick={sendPubToEncrypt}>
                  {t("crypto.asym.useToEncrypt")}
                </button>
              {/if}
            </div>
          </div>
          <textarea class="textarea mono key-area" readonly value={displayedGeneratedPub}></textarea>
          {#if formatInlineFp(genPubFp)}
            <div class="inline-fp">
              <span class="inline-fp-label">{t("crypto.asym.fpLabel")}:</span>
              <code class="mono inline-fp-val">{formatInlineFp(genPubFp)}</code>
              <CopyButton text={formatInlineFp(genPubFp)} />
            </div>
          {/if}
        </div>
      </div>
    {/if}
  {:else if subTab === "derive"}
    <div class="inputs-stack">
      <div class="field-group">
        <div class="field-header">
          <div class="hdr-left">
            <span class="field-label">{t("crypto.asym.privateKey")}</span>
            {#if detectedDerivePrivKey?.ok}
              <span class="badge badge-primary">{detectedDerivePrivKey.info.detail}</span>
            {:else if detectedDerivePrivKey && !detectedDerivePrivKey.ok}
              <span class="badge badge-danger">{t("common.invalid")}</span>
            {:else}
              <span class="key-hint">{t("crypto.asym.privKeyHint")}</span>
            {/if}
          </div>
          <div class="hdr-right">
            <input
              bind:this={derivePrivKeyFileEl}
              type="file"
              class="sr-only"
              onchange={(e) =>
                loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => {
                  derivePrivateKey = txt;
                  derivedPub = null;
                  deriveError = "";
                })}
            />
            <button type="button" class="btn btn-sm" onclick={() => derivePrivKeyFileEl?.click()}>
              <Icon name="upload" size={13} />
              <span>{t("crypto.loadKeyFile")}</span>
            </button>
            {#if derivePrivateKey}
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => {
                  derivePrivateKey = "";
                  derivedPub = null;
                  deriveError = "";
                }}
              >
                {t("common.clear")}
              </button>
            {/if}
          </div>
        </div>
        <textarea
          class="textarea mono"
          rows="6"
          style="min-height: 135px"
          placeholder="-----BEGIN PRIVATE KEY----- / -----BEGIN RSA PRIVATE KEY----- / -----BEGIN OPENSSH PRIVATE KEY-----"
          bind:value={derivePrivateKey}
          oninput={() => {
            derivedPub = null;
            deriveError = "";
          }}></textarea>
        {#if detectedDerivePrivKey && !detectedDerivePrivKey.ok}
          <div class="inline-err mono">{detectedDerivePrivKey.error}</div>
        {/if}
      </div>

      <div class="action-bar">
        <button
          type="button"
          class="btn btn-primary"
          onclick={handleDerivePublicKey}
          disabled={deriveBusy || !derivePrivateKey.trim()}
        >
          <Icon name="key" size={14} />
          <span>{deriveBusy ? t("crypto.asym.deriving") : t("crypto.asym.runDerive")}</span>
        </button>
      </div>

      {#if deriveError}
        <div class="alert alert-error mono">{deriveError}</div>
      {/if}

      {#if derivedPub}
        <div class="output-card">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.publicKey")}</span>
              <span class="badge badge-success">{derivedPub.detail}</span>
              <div class="segmented mini-seg">
                {#each ["PEM", "SSH", "PGP"] as fmt (fmt)}
                  <button
                    type="button"
                    class:active={derivePubViewFormat === fmt}
                    onclick={() => (derivePubViewFormat = fmt as PublicKeyFormat)}
                  >
                    {fmt}
                  </button>
                {/each}
              </div>
            </div>
            <div class="hdr-right">
              <CopyButton text={displayedDerivedPub} />
              <button type="button" class="btn btn-sm" onclick={downloadDerivedPublic}>
                <Icon name="download" size={13} />
              </button>
              <button type="button" class="btn btn-sm" onclick={sendDerivedPubToVerify}>
                {t("crypto.asym.useToVerify")}
              </button>
              {#if derivedPub.algorithm === "RSA"}
                <button type="button" class="btn btn-sm" onclick={sendDerivedPubToEncrypt}>
                  {t("crypto.asym.useToEncrypt")}
                </button>
              {/if}
            </div>
          </div>
          <textarea class="textarea mono key-area" readonly value={displayedDerivedPub}></textarea>
          {#if formatInlineFp(derivedPubFp)}
            <div class="inline-fp">
              <span class="inline-fp-label">{t("crypto.asym.fpLabel")}:</span>
              <code class="mono inline-fp-val">{formatInlineFp(derivedPubFp)}</code>
              <CopyButton text={formatInlineFp(derivedPubFp)} />
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {:else if subTab === "fingerprint"}
    <div class="inputs-stack">
      <div class="field-group">
        <div class="field-header">
          <div class="hdr-left">
            <span class="field-label">{t("crypto.asym.publicKey")}</span>
            {#if fpResult}
              <span class="badge badge-primary">{fpResult.detail}</span>
            {:else if fpError}
              <span class="badge badge-danger">{t("common.invalid")}</span>
            {:else}
              <span class="key-hint">{t("crypto.asym.fpHint")}</span>
            {/if}
          </div>
          <div class="hdr-right">
            <input
              bind:this={fpFileEl}
              type="file"
              class="sr-only"
              onchange={(e) =>
                loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => (fpInput = txt))}
            />
            <button type="button" class="btn btn-sm" onclick={() => fpFileEl?.click()}>
              <Icon name="upload" size={13} />
              <span>{t("crypto.loadKeyFile")}</span>
            </button>
            {#if fpInput}
              <button type="button" class="btn btn-sm" onclick={() => (fpInput = "")}>
                {t("common.clear")}
              </button>
            {/if}
          </div>
        </div>
        <textarea
          class="textarea mono"
          rows="6"
          style="min-height: 135px"
          placeholder="ssh-ed25519 AAAA... / ssh-rsa AAAA... / -----BEGIN PGP PUBLIC KEY BLOCK----- / -----BEGIN PUBLIC KEY-----"
          bind:value={fpInput}></textarea>
        {#if fpError}
          <div class="inline-err mono">{fpError}</div>
        {/if}
      </div>

      {#if fpResult}
        <div class="fp-card">
          <div class="fp-card-header">
            <span class="badge badge-success">{fpResult.format}</span>
            <strong>{fpResult.detail}</strong>
            {#if fpResult.comment}
              <span class="fp-comment">{t("crypto.asym.fpComment")}: {fpResult.comment}</span>
            {/if}
          </div>

          {#if fpResult.format === "SSH"}
            <div class="fp-rows">
              {#if fpResult.sshSha256}
                <div class="fp-row">
                  <div class="fp-row-label">SHA-256 (OpenSSH)</div>
                  <div class="fp-row-val">
                    <code class="mono">{fpResult.sshSha256}</code>
                    <CopyButton text={fpResult.sshSha256} />
                  </div>
                </div>
              {/if}
              {#if fpResult.sshMd5}
                <div class="fp-row">
                  <div class="fp-row-label">MD5 (Legacy)</div>
                  <div class="fp-row-val">
                    <code class="mono">{fpResult.sshMd5}</code>
                    <CopyButton text={fpResult.sshMd5} />
                  </div>
                </div>
              {/if}
              {#if fpResult.sshSha256Hex}
                <div class="fp-row">
                  <div class="fp-row-label">SHA-256 ({t("crypto.asym.fpRawHex")})</div>
                  <div class="fp-row-val">
                    <code class="mono">{fpResult.sshSha256Hex}</code>
                    <CopyButton text={fpResult.sshSha256Hex} />
                  </div>
                </div>
              {/if}
            </div>
          {:else if fpResult.format === "PGP" && fpResult.pgpKeys}
            {#if fpResult.pgpUserIds && fpResult.pgpUserIds.length > 0}
              <div class="fp-uids">
                <span class="fp-row-label">{t("crypto.asym.fpUserIds")}:</span>
                {#each fpResult.pgpUserIds as uid (uid)}
                  <span class="badge">{uid}</span>
                {/each}
              </div>
            {/if}

            <div class="fp-pgp-list">
              {#each fpResult.pgpKeys as pk, idx (pk.fingerprintHex + idx)}
                <div class="fp-pgp-item">
                  <div class="fp-pgp-head">
                    <span class="badge" class:badge-primary={pk.role === "primary"}>
                      {pk.role === "primary" ? t("crypto.asym.fpPrimary") : t("crypto.asym.fpSubkey")}
                    </span>
                    <span class="fp-pgp-alg">v{pk.version} · {pk.algorithm} · {pk.hashAlgorithm}</span>
                    {#if pk.createdAt}
                      <span class="fp-pgp-date">{t("crypto.asym.fpCreated")}: {pk.createdAt}</span>
                    {/if}
                  </div>
                  <div class="fp-rows">
                    <div class="fp-row">
                      <div class="fp-row-label">{t("crypto.asym.fpLabel")}</div>
                      <div class="fp-row-val">
                        <code class="mono">{pk.fingerprintFormatted}</code>
                        <CopyButton text={pk.fingerprintHex} />
                      </div>
                    </div>
                    <div class="fp-row-pair">
                      <div class="fp-row">
                        <div class="fp-row-label">{t("crypto.asym.fpLongKeyId")}</div>
                        <div class="fp-row-val">
                          <code class="mono">{pk.longKeyId}</code>
                          <CopyButton text={pk.longKeyId} />
                        </div>
                      </div>
                      <div class="fp-row">
                        <div class="fp-row-label">{t("crypto.asym.fpShortKeyId")}</div>
                        <div class="fp-row-val">
                          <code class="mono">{pk.shortKeyId}</code>
                          <CopyButton text={pk.shortKeyId} />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              {/each}
            </div>
          {:else if fpResult.format === "PEM"}
            <div class="fp-rows">
              {#if fpResult.spkiSha256Base64}
                <div class="fp-row">
                  <div class="fp-row-label">SPKI SHA-256 (Base64)</div>
                  <div class="fp-row-val">
                    <code class="mono">{fpResult.spkiSha256Base64}</code>
                    <CopyButton text={fpResult.spkiSha256Base64} />
                  </div>
                </div>
              {/if}
              {#if fpResult.spkiSha256Hex}
                <div class="fp-row">
                  <div class="fp-row-label">SPKI SHA-256 ({t("crypto.asym.fpRawHex")})</div>
                  <div class="fp-row-val">
                    <code class="mono">{fpResult.spkiSha256Hex}</code>
                    <CopyButton text={fpResult.spkiSha256Hex} />
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {:else if subTab === "sign"}
    <div class="inputs-stack">
      <div class="field-group">
        <div class="field-header">
          <div class="hdr-left">
            <span class="field-label">{t("crypto.asym.privateKey")}</span>
            {#if detectedPrivKey?.ok}
              <span class="badge badge-primary">{detectedPrivKey.info.detail}</span>
            {:else if detectedPrivKey && !detectedPrivKey.ok}
              <span class="badge badge-danger">{t("common.invalid")}</span>
            {:else}
              <span class="key-hint">{t("crypto.asym.privKeyHint")}</span>
            {/if}
          </div>
          <div class="hdr-right">
            <input
              bind:this={privKeyFileEl}
              type="file"
              class="sr-only"
              onchange={(e) =>
                loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => (signPrivateKey = txt))}
            />
            <button type="button" class="btn btn-sm" onclick={() => privKeyFileEl?.click()}>
              <Icon name="upload" size={13} />
              <span>{t("crypto.loadKeyFile")}</span>
            </button>
            {#if signPrivateKey}
              <button type="button" class="btn btn-sm" onclick={() => (signPrivateKey = "")}>
                {t("common.clear")}
              </button>
            {/if}
          </div>
        </div>
        <textarea
          class="textarea mono"
          rows="5"
          style="min-height: 115px"
          placeholder="-----BEGIN PRIVATE KEY-----&#10;..."
          bind:value={signPrivateKey}></textarea>
        {#if detectedPrivKey && !detectedPrivKey.ok}
          <div class="inline-err mono">{detectedPrivKey.error}</div>
        {/if}
      </div>

      {#if !detectedPrivKey?.ok || detectedPrivKey.info.algorithm === "RSA"}
        <div class="toolbar" style="margin-bottom: 0">
          <label class="inline-opt">
            <span>{t("crypto.asym.rsaScheme")}</span>
            <select class="select opt-select" bind:value={signRsaScheme}>
              <option value="RSASSA-PKCS1-v1_5">RSASSA-PKCS1-v1_5</option>
              <option value="RSA-PSS">RSA-PSS</option>
            </select>
          </label>
          <label class="inline-opt">
            <span>{t("crypto.asym.hash")}</span>
            <select class="select opt-select" bind:value={signHash}>
              <option value="SHA-256">SHA-256</option>
              <option value="SHA-384">SHA-384</option>
              <option value="SHA-512">SHA-512</option>
            </select>
          </label>
        </div>
      {/if}

      <BinaryInput
        label={t("crypto.asym.message")}
        bind:format={signMsgFormat}
        bind:textValue={signMsgText}
        bind:fileValue={signMsgFile}
        multiline={true}
        rows={4}
      />

      <div class="action-bar">
        <button type="button" class="btn btn-primary" onclick={handleSign} disabled={signBusy}>
          <Icon name="pencil" size={14} />
          <span>{t("crypto.asym.runSign")}</span>
        </button>
        {#if signResultBytes}
          <button type="button" class="btn" onclick={sendSignToVerify}>
            <Icon name="shield" size={14} />
            <span>{t("crypto.asym.sendToVerify")}</span>
          </button>
        {/if}
      </div>

      {#if signError}
        <div class="alert alert-error mono">{signError}</div>
      {/if}

      {#if signResultBytes}
        <div class="output-card">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.signature")}</span>
              <span class="badge badge-success">{signResultBytes.length} B</span>
            </div>
            <div class="hdr-right">
              <div class="segmented mini-seg">
                <button
                  type="button"
                  class:active={signOutFormat === "base64"}
                  onclick={() => (signOutFormat = "base64")}
                >
                  Base64
                </button>
                <button type="button" class:active={signOutFormat === "hex"} onclick={() => (signOutFormat = "hex")}>
                  Hex
                </button>
              </div>
              <CopyButton text={signResultText} />
              <button type="button" class="btn btn-sm" onclick={() => downloadBytes(signResultBytes!, "signature.sig")}>
                <Icon name="download" size={13} />
                <span>{t("crypto.downloadBin")}</span>
              </button>
            </div>
          </div>
          <textarea class="textarea mono" rows="3" style="min-height: 82px" readonly value={signResultText}></textarea>
        </div>
      {/if}
    </div>
  {:else if subTab === "verify"}
    <div class="inputs-stack">
      <div class="field-group">
        <div class="field-header">
          <div class="hdr-left">
            <span class="field-label">{t("crypto.asym.publicKey")}</span>
            {#if detectedPubKey?.ok}
              <span class="badge badge-primary">{detectedPubKey.info.detail}</span>
            {:else if detectedPubKey && !detectedPubKey.ok}
              <span class="badge badge-danger">{t("common.invalid")}</span>
            {:else}
              <span class="key-hint">{t("crypto.asym.pubKeyHint")}</span>
            {/if}
          </div>
          <div class="hdr-right">
            <input
              bind:this={pubKeyFileEl}
              type="file"
              class="sr-only"
              onchange={(e) =>
                loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => (verifyPublicKey = txt))}
            />
            <button type="button" class="btn btn-sm" onclick={() => pubKeyFileEl?.click()}>
              <Icon name="upload" size={13} />
              <span>{t("crypto.loadKeyFile")}</span>
            </button>
            {#if verifyPublicKey}
              <button type="button" class="btn btn-sm" onclick={() => (verifyPublicKey = "")}>
                {t("common.clear")}
              </button>
            {/if}
          </div>
        </div>
        <textarea
          class="textarea mono"
          rows="5"
          style="min-height: 115px"
          placeholder="-----BEGIN PUBLIC KEY----- / ssh-rsa ... / ssh-ed25519 ... / -----BEGIN PGP PUBLIC KEY BLOCK-----"
          bind:value={verifyPublicKey}></textarea>
        {#if detectedPubKey && !detectedPubKey.ok}
          <div class="inline-err mono">{detectedPubKey.error}</div>
        {/if}
      </div>

      {#if !detectedPubKey?.ok || detectedPubKey.info.algorithm === "RSA"}
        <div class="toolbar" style="margin-bottom: 0">
          <label class="inline-opt">
            <span>{t("crypto.asym.rsaScheme")}</span>
            <select class="select opt-select" bind:value={verifyRsaScheme}>
              <option value="RSASSA-PKCS1-v1_5">RSASSA-PKCS1-v1_5</option>
              <option value="RSA-PSS">RSA-PSS</option>
            </select>
          </label>
          <label class="inline-opt">
            <span>{t("crypto.asym.hash")}</span>
            <select class="select opt-select" bind:value={verifyHash}>
              <option value="SHA-256">SHA-256</option>
              <option value="SHA-384">SHA-384</option>
              <option value="SHA-512">SHA-512</option>
            </select>
          </label>
        </div>
      {/if}

      <BinaryInput
        label={t("crypto.asym.message")}
        bind:format={verifyMsgFormat}
        bind:textValue={verifyMsgText}
        bind:fileValue={verifyMsgFile}
        multiline={true}
        rows={4}
      />

      <BinaryInput
        label={t("crypto.asym.signature")}
        bind:format={verifySigFormat}
        bind:textValue={verifySigText}
        bind:fileValue={verifySigFile}
        allowedFormats={["base64", "hex", "file"]}
        multiline={true}
        rows={3}
      />

      <div class="action-bar">
        <button type="button" class="btn btn-primary" onclick={handleVerify} disabled={verifyBusy}>
          <Icon name="shield" size={14} />
          <span>{t("crypto.asym.runVerify")}</span>
        </button>
      </div>

      {#if verifyError}
        <div class="alert alert-error mono">{verifyError}</div>
      {/if}

      {#if verifyResult}
        <div class="alert" class:alert-success={verifyResult.valid} class:alert-error={!verifyResult.valid}>
          <div class="verify-banner">
            <Icon name={verifyResult.valid ? "check" : "x"} size={18} />
            <strong>
              {verifyResult.valid ? t("crypto.asym.sigValid") : t("crypto.asym.sigInvalid")}
            </strong>
            <span class="badge">{verifyResult.detail}</span>
          </div>
        </div>
      {/if}
    </div>
  {:else}
    <!-- RSA Data Encrypt / Decrypt -->
    <div class="inputs-stack">
      <div class="toolbar" style="margin-bottom: 0">
        <div class="segmented">
          <button
            type="button"
            class:active={rsaOp === "encrypt"}
            onclick={() => {
              rsaOp = "encrypt";
              rsaResultBytes = null;
              rsaError = "";
            }}
          >
            <Icon name="lock" size={14} />
            <span>{t("crypto.asym.rsaPubEncrypt")}</span>
          </button>
          <button
            type="button"
            class:active={rsaOp === "decrypt"}
            onclick={() => {
              rsaOp = "decrypt";
              if (rsaDataFormat === "text") rsaDataFormat = "base64";
              rsaResultBytes = null;
              rsaError = "";
            }}
          >
            <Icon name="unlock" size={14} />
            <span>{t("crypto.asym.rsaPrivDecrypt")}</span>
          </button>
        </div>

        <label class="inline-opt">
          <span>{t("crypto.asym.paddingScheme")}</span>
          <select
            class="select opt-select"
            bind:value={rsaEncScheme}
            onchange={() => {
              rsaResultBytes = null;
              rsaError = "";
            }}
          >
            <option value="RSA-OAEP">RSA-OAEP</option>
            <option value="RSAES-PKCS1-v1_5">RSAES-PKCS1-v1_5</option>
          </select>
        </label>

        {#if rsaEncScheme === "RSA-OAEP"}
          <label class="inline-opt">
            <span>{t("crypto.asym.hash")}</span>
            <select
              class="select opt-select"
              bind:value={rsaOaepHash}
              onchange={() => {
                rsaResultBytes = null;
                rsaError = "";
              }}
            >
              <option value="SHA-256">SHA-256</option>
              <option value="SHA-1">SHA-1</option>
              <option value="SHA-384">SHA-384</option>
              <option value="SHA-512">SHA-512</option>
            </select>
          </label>
        {/if}
      </div>

      {#if rsaOp === "encrypt"}
        <div class="field-group">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.publicKey")}</span>
              {#if detectedRsaPubKey?.ok}
                {#if detectedRsaPubKey.info.algorithm === "RSA"}
                  <span class="badge badge-primary">{detectedRsaPubKey.info.detail}</span>
                {:else}
                  <span class="badge badge-danger">{t("crypto.asym.rsaOnly")}</span>
                {/if}
              {:else if detectedRsaPubKey && !detectedRsaPubKey.ok}
                <span class="badge badge-danger">{t("common.invalid")}</span>
              {:else}
                <span class="key-hint">{t("crypto.asym.rsaPubKeyHint")}</span>
              {/if}
            </div>
            <div class="hdr-right">
              <input
                bind:this={rsaPubKeyFileEl}
                type="file"
                class="sr-only"
                onchange={(e) =>
                  loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => (rsaPublicKey = txt))}
              />
              <button type="button" class="btn btn-sm" onclick={() => rsaPubKeyFileEl?.click()}>
                <Icon name="upload" size={13} />
                <span>{t("crypto.loadKeyFile")}</span>
              </button>
              {#if rsaPublicKey}
                <button type="button" class="btn btn-sm" onclick={() => (rsaPublicKey = "")}>
                  {t("common.clear")}
                </button>
              {/if}
            </div>
          </div>
          <textarea
            class="textarea mono"
            rows="5"
            style="min-height: 115px"
            placeholder="-----BEGIN PUBLIC KEY----- / ssh-rsa ... / -----BEGIN PGP PUBLIC KEY BLOCK-----"
            bind:value={rsaPublicKey}></textarea>
          {#if detectedRsaPubKey && !detectedRsaPubKey.ok}
            <div class="inline-err mono">{detectedRsaPubKey.error}</div>
          {/if}
        </div>
      {:else}
        <div class="field-group">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">{t("crypto.asym.privateKey")}</span>
              {#if detectedRsaPrivKey?.ok}
                {#if detectedRsaPrivKey.info.algorithm === "RSA"}
                  <span class="badge badge-primary">{detectedRsaPrivKey.info.detail}</span>
                {:else}
                  <span class="badge badge-danger">{t("crypto.asym.rsaOnly")}</span>
                {/if}
              {:else if detectedRsaPrivKey && !detectedRsaPrivKey.ok}
                <span class="badge badge-danger">{t("common.invalid")}</span>
              {:else}
                <span class="key-hint">{t("crypto.asym.rsaPrivKeyHint")}</span>
              {/if}
            </div>
            <div class="hdr-right">
              <input
                bind:this={rsaPrivKeyFileEl}
                type="file"
                class="sr-only"
                onchange={(e) =>
                  loadTextFile((e.currentTarget as HTMLInputElement).files?.[0], (txt) => (rsaPrivateKey = txt))}
              />
              <button type="button" class="btn btn-sm" onclick={() => rsaPrivKeyFileEl?.click()}>
                <Icon name="upload" size={13} />
                <span>{t("crypto.loadKeyFile")}</span>
              </button>
              {#if rsaPrivateKey}
                <button type="button" class="btn btn-sm" onclick={() => (rsaPrivateKey = "")}>
                  {t("common.clear")}
                </button>
              {/if}
            </div>
          </div>
          <textarea
            class="textarea mono"
            rows="5"
            style="min-height: 115px"
            placeholder="-----BEGIN PRIVATE KEY-----&#10;..."
            bind:value={rsaPrivateKey}></textarea>
          {#if detectedRsaPrivKey && !detectedRsaPrivKey.ok}
            <div class="inline-err mono">{detectedRsaPrivKey.error}</div>
          {/if}
        </div>
      {/if}

      <BinaryInput
        label={rsaOp === "encrypt" ? t("crypto.aes.plaintext") : t("crypto.aes.ciphertext")}
        bind:format={rsaDataFormat}
        bind:textValue={rsaDataText}
        bind:fileValue={rsaDataFile}
        allowedFormats={rsaOp === "encrypt" ? ["text", "base64", "hex", "file"] : ["base64", "hex", "file"]}
        multiline={true}
        rows={4}
      />

      <div class="action-bar">
        <button type="button" class="btn btn-primary" onclick={handleRsaCrypto} disabled={rsaBusy}>
          <Icon name={rsaOp === "encrypt" ? "lock" : "unlock"} size={14} />
          <span>{rsaOp === "encrypt" ? t("crypto.aes.runEncrypt") : t("crypto.aes.runDecrypt")}</span>
        </button>

        {#if rsaResultBytes}
          <button type="button" class="btn" onclick={swapRsaOperation}>
            <Icon name="arrow-left-right" size={14} />
            <span>{rsaOp === "encrypt" ? t("crypto.aes.useForDecrypt") : t("crypto.aes.useForEncrypt")}</span>
          </button>
        {/if}
      </div>

      {#if rsaError}
        <div class="alert alert-error mono">{rsaError}</div>
      {/if}

      {#if rsaResultBytes}
        <div class="output-card">
          <div class="field-header">
            <div class="hdr-left">
              <span class="field-label">
                {rsaOp === "encrypt" ? t("crypto.aes.ciphertext") : t("crypto.aes.plaintext")}
              </span>
              <span class="badge badge-success">{formatByteSize(rsaResultBytes.length)} ({rsaResultBytes.length} B)</span>
            </div>
            <div class="hdr-right">
              {#if rsaOp === "encrypt"}
                <div class="segmented mini-seg">
                  <button
                    type="button"
                    class:active={rsaEncOutFormat === "base64"}
                    onclick={() => (rsaEncOutFormat = "base64")}
                  >
                    Base64
                  </button>
                  <button
                    type="button"
                    class:active={rsaEncOutFormat === "hex"}
                    onclick={() => (rsaEncOutFormat = "hex")}
                  >
                    Hex
                  </button>
                </div>
              {:else}
                <div class="segmented mini-seg">
                  <button
                    type="button"
                    class:active={rsaDecOutFormat === "text"}
                    onclick={() => (rsaDecOutFormat = "text")}
                  >
                    {t("crypto.fmt.text")}
                  </button>
                  <button
                    type="button"
                    class:active={rsaDecOutFormat === "base64"}
                    onclick={() => (rsaDecOutFormat = "base64")}
                  >
                    Base64
                  </button>
                  <button
                    type="button"
                    class:active={rsaDecOutFormat === "hex"}
                    onclick={() => (rsaDecOutFormat = "hex")}
                  >
                    Hex
                  </button>
                </div>
              {/if}
              <CopyButton text={rsaResultText} />
              <button
                type="button"
                class="btn btn-sm"
                onclick={() =>
                  downloadBytes(rsaResultBytes!, rsaOp === "encrypt" ? "rsa-encrypted.bin" : "rsa-decrypted.bin")}
              >
                <Icon name="download" size={13} />
                <span>{t("crypto.downloadBin")}</span>
              </button>
            </div>
          </div>
          <textarea class="textarea mono" rows="4" style="min-height: 96px" readonly value={rsaResultText}></textarea>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .crypto-section {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .inputs-stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .hdr-left,
  .hdr-right {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .key-hint {
    font-size: 11px;
    color: var(--text-muted);
  }

  .key-area {
    min-height: 220px;
    font-size: 12px;
  }

  .mini-seg button {
    padding: 3px 8px;
    font-size: 12px;
  }

  .inline-opt {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .opt-select {
    width: auto;
    padding: 4px 8px;
    font-size: 12px;
  }

  .action-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .output-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .inline-err {
    font-size: 12px;
    color: var(--danger);
  }

  .verify-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .inline-fp {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 12px;
  }

  .inline-fp-label {
    color: var(--text-tertiary);
    flex-shrink: 0;
  }

  .inline-fp-val {
    flex: 1;
    min-width: 0;
    color: var(--text-primary);
    word-break: break-all;
  }

  .fp-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .fp-card-header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 13px;
  }

  .fp-comment {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .fp-uids {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .fp-rows {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .fp-row-pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 10px;
  }

  .fp-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .fp-row-label {
    font-size: 11px;
    color: var(--text-tertiary);
    font-weight: 500;
  }

  .fp-row-val {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
  }

  .fp-row-val code {
    font-size: 12px;
    word-break: break-all;
    color: var(--text-primary);
  }

  .fp-pgp-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .fp-pgp-item {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .fp-pgp-item:first-child {
    padding-top: 0;
    border-top: none;
  }

  .fp-pgp-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 12px;
  }

  .fp-pgp-alg {
    font-weight: 600;
    color: var(--text-primary);
  }

  .fp-pgp-date {
    color: var(--text-tertiary);
  }
</style>

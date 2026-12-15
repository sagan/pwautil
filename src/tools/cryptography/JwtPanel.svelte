<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import type { TextDataFormat } from "./bytes";
  import {
    createSampleHeader,
    createSamplePayload,
    decodeJwt,
    encodeJwt,
    generateJwtKeyPair,
    generateRandomHmacSecret,
    getJwtAlgCategory,
    isSupportedJwtAlgorithm,
    JWT_ALGORITHMS,
    SAMPLE_JWT_SECRET,
    verifyJwtSignature,
    type DecodedJwt,
    type JwtAlgorithm,
    type JwtHmacAlg,
  } from "./jwt";
  import { readQueryEnum, syncCryptoUrl } from "./url-state";

  const initSp = router.getQueryParams();
  let mode = $state<"decode" | "encode">(readQueryEnum(initSp, "op", ["decode", "encode"] as const, "decode"));

  // Decode state
  let decodeToken = $state("");
  let verifyKey = $state("");
  let verifySecretFormat = $state<TextDataFormat>("text");
  let verifyState = $state<
    | { status: "idle" }
    | { status: "unsigned" }
    | { status: "valid" }
    | { status: "invalid" }
    | { status: "error"; message: string }
  >({ status: "idle" });

  // Encode state
  let encodeAlg = $state<JwtAlgorithm>(readQueryEnum(initSp, "alg", JWT_ALGORITHMS, "HS256"));
  let encodeHeader = $state(createSampleHeader(readQueryEnum(initSp, "alg", JWT_ALGORITHMS, "HS256")));
  let encodePayload = $state(createSamplePayload());
  let encodeSecret = $state(SAMPLE_JWT_SECRET);
  let encodeSecretFormat = $state<TextDataFormat>("text");
  let encodePrivateKey = $state("");
  let generatedPublicKey = $state("");
  let generatingKey = $state(false);
  let keyGenError = $state("");
  let encodedToken = $state("");
  let encodeError = $state("");

  $effect(() => {
    syncCryptoUrl("jwt", {
      op: mode !== "decode" ? mode : undefined,
      alg: mode === "encode" && encodeAlg !== "HS256" ? encodeAlg : undefined,
    });
  });

  // Decode derived result
  let decodeResult = $derived.by((): { decoded: DecodedJwt | null; error: string } => {
    const raw = decodeToken.trim();
    if (!raw) return { decoded: null, error: "" };
    try {
      return { decoded: decodeJwt(raw), error: "" };
    } catch (e) {
      return { decoded: null, error: e instanceof Error ? e.message : String(e) };
    }
  });

  let decodedAlgCategory = $derived(decodeResult.decoded ? getJwtAlgCategory(decodeResult.decoded.alg) : null);
  let encodeAlgCategory = $derived(getJwtAlgCategory(encodeAlg));

  // Reactive signature verification in Decode mode
  $effect(() => {
    const token = decodeToken.trim();
    const res = decodeResult;
    const key = verifyKey;
    const fmt = verifySecretFormat;

    if (!token || !res.decoded) {
      verifyState = { status: "idle" };
      return;
    }
    if (res.decoded.alg === "none") {
      verifyState = { status: "unsigned" };
      return;
    }
    if (!isSupportedJwtAlgorithm(res.decoded.alg)) {
      verifyState = { status: "idle" };
      return;
    }
    if (!key.trim()) {
      verifyState = { status: "idle" };
      return;
    }

    let cancelled = false;
    verifyJwtSignature({
      token,
      secretOrPublicKey: key,
      secretFormat: fmt,
    })
      .then((out) => {
        if (cancelled) return;
        if (out.unsigned) {
          verifyState = { status: "unsigned" };
        } else {
          verifyState = out.valid ? { status: "valid" } : { status: "invalid" };
        }
      })
      .catch((e) => {
        if (cancelled) return;
        verifyState = { status: "error", message: e instanceof Error ? e.message : String(e) };
      });

    return () => {
      cancelled = true;
    };
  });

  // Record history when decoding succeeds
  $effect(() => {
    if (mode !== "decode") return;
    const d = decodeResult.decoded;
    if (!d) return;
    historyStore.recordDebounced("cryptography", {
      summary: `JWT Decode (${d.alg || "JWT"} · ${d.isExpired === null ? "Decoded" : d.isExpired ? t("jwt.expired") : t("jwt.active")})`,
      inputPreview: decodeToken.trim(),
      outputPreview: d.payloadJson,
      params: { tab: "jwt" },
    });
  });

  // Reactive JWT encoding in Encode mode
  $effect(() => {
    if (mode !== "encode") return;
    const header = encodeHeader;
    const payload = encodePayload;
    const alg = encodeAlg;
    const cat = getJwtAlgCategory(alg);
    const secretOrKey = cat === "hmac" ? encodeSecret : encodePrivateKey;
    const fmt = encodeSecretFormat;

    if (!header.trim() || !payload.trim()) {
      encodedToken = "";
      encodeError = "";
      return;
    }

    if (alg !== "none" && !secretOrKey.trim()) {
      encodedToken = "";
      encodeError = "";
      return;
    }

    let cancelled = false;
    encodeJwt({
      headerJson: header,
      payloadJson: payload,
      algorithm: alg,
      secretOrPrivateKey: secretOrKey,
      secretFormat: fmt,
    })
      .then((token) => {
        if (cancelled) return;
        encodedToken = token;
        encodeError = "";
        historyStore.recordDebounced("cryptography", {
          summary: `JWT Encode (${alg})`,
          inputPreview: payload.trim().slice(0, 160),
          outputPreview: token,
          params: { tab: "jwt", op: "encode", alg },
        });
      })
      .catch((e) => {
        if (cancelled) return;
        encodedToken = "";
        encodeError = e instanceof Error ? e.message : String(e);
      });

    return () => {
      cancelled = true;
    };
  });

  function onAlgChange(nextAlg: JwtAlgorithm) {
    encodeAlg = nextAlg;
    keyGenError = "";
    try {
      const parsed = JSON.parse(encodeHeader);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        parsed.alg = nextAlg;
        encodeHeader = JSON.stringify(parsed, null, 2);
      }
    } catch {
      // Keep user's in-progress JSON untouched
    }
  }

  async function loadDecodeSample() {
    const sampleHeader = createSampleHeader("HS256");
    const samplePayload = createSamplePayload();
    const token = await encodeJwt({
      headerJson: sampleHeader,
      payloadJson: samplePayload,
      algorithm: "HS256",
      secretOrPrivateKey: SAMPLE_JWT_SECRET,
      secretFormat: "text",
    });
    decodeToken = token;
    verifySecretFormat = "text";
    verifyKey = SAMPLE_JWT_SECRET;
  }

  function clearDecode() {
    decodeToken = "";
    verifyKey = "";
    verifyState = { status: "idle" };
  }

  function editDecodedInEncode() {
    const d = decodeResult.decoded;
    if (!d) return;
    if (isSupportedJwtAlgorithm(d.alg)) {
      encodeAlg = d.alg;
    }
    encodeHeader = d.headerJson;
    encodePayload = d.payloadJson;
    if (getJwtAlgCategory(d.alg) === "hmac" && verifyKey) {
      encodeSecret = verifyKey;
      encodeSecretFormat = verifySecretFormat;
    }
    mode = "encode";
  }

  function sendEncodedToDecode() {
    if (!encodedToken) return;
    decodeToken = encodedToken;
    if (encodeAlgCategory === "hmac") {
      verifyKey = encodeSecret;
      verifySecretFormat = encodeSecretFormat;
    } else if (generatedPublicKey) {
      verifyKey = generatedPublicKey;
    } else {
      verifyKey = "";
    }
    mode = "decode";
  }

  function loadEncodeSample() {
    encodeHeader = createSampleHeader(encodeAlg);
    encodePayload = createSamplePayload();
    if (encodeAlgCategory === "hmac") {
      encodeSecretFormat = "text";
      encodeSecret = SAMPLE_JWT_SECRET;
    }
  }

  function clearEncode() {
    encodeHeader = createSampleHeader(encodeAlg);
    encodePayload = "{\n  \n}";
    encodedToken = "";
    encodeError = "";
    if (encodeAlgCategory === "hmac") {
      encodeSecret = "";
    } else {
      encodePrivateKey = "";
      generatedPublicKey = "";
    }
  }

  function formatJsonField(which: "header" | "payload") {
    try {
      if (which === "header") {
        encodeHeader = JSON.stringify(JSON.parse(encodeHeader), null, 2);
      } else {
        encodePayload = JSON.stringify(JSON.parse(encodePayload), null, 2);
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  function addPayloadClaim(kind: "iat" | "exp1h" | "exp24h" | "exp7d" | "jti") {
    let obj: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(encodePayload);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = {};
    }
    const now = Math.floor(Date.now() / 1000);
    switch (kind) {
      case "iat":
        obj.iat = now;
        break;
      case "exp1h":
        obj.exp = now + 3600;
        break;
      case "exp24h":
        obj.exp = now + 86400;
        break;
      case "exp7d":
        obj.exp = now + 7 * 86400;
        break;
      case "jti":
        obj.jti = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : generateRandomHmacSecret(16);
        break;
    }
    encodePayload = JSON.stringify(obj, null, 2);
  }

  async function onGenerateKeyPair() {
    if (encodeAlg === "none" || encodeAlgCategory === "hmac") return;
    generatingKey = true;
    keyGenError = "";
    try {
      const pair = await generateJwtKeyPair(encodeAlg as Exclude<JwtAlgorithm, JwtHmacAlg | "none">);
      encodePrivateKey = pair.privateKeyPem;
      generatedPublicKey = pair.publicKeyPem;
    } catch (e) {
      keyGenError = e instanceof Error ? e.message : String(e);
    } finally {
      generatingKey = false;
    }
  }

  function fmtUnix(sec: number): string {
    const d = new Date(sec * 1000);
    return `${d.toLocaleString()} (${formatRelativeTime(sec * 1000, i18n.locale)})`;
  }
</script>

<div class="jwt-panel">
  <div class="toolbar">
    <div class="segmented">
      <button type="button" class:active={mode === "decode"} onclick={() => (mode = "decode")}>
        {t("jwt.mode.decode")}
      </button>
      <button type="button" class:active={mode === "encode"} onclick={() => (mode = "encode")}>
        {t("jwt.mode.encode")}
      </button>
    </div>

    {#if mode === "encode"}
      <label class="inline-option">
        <span class="field-label">{t("jwt.algorithm")}</span>
        <select
          class="select alg-select"
          value={encodeAlg}
          onchange={(e) => onAlgChange((e.currentTarget as HTMLSelectElement).value as JwtAlgorithm)}
        >
          <optgroup label="HMAC (Symmetric)">
            <option value="HS256">HS256</option>
            <option value="HS384">HS384</option>
            <option value="HS512">HS512</option>
          </optgroup>
          <optgroup label="RSA PKCS#1 v1.5">
            <option value="RS256">RS256</option>
            <option value="RS384">RS384</option>
            <option value="RS512">RS512</option>
          </optgroup>
          <optgroup label="RSA-PSS">
            <option value="PS256">PS256</option>
            <option value="PS384">PS384</option>
            <option value="PS512">PS512</option>
          </optgroup>
          <optgroup label="ECDSA">
            <option value="ES256">ES256</option>
            <option value="ES384">ES384</option>
            <option value="ES512">ES512</option>
          </optgroup>
          <optgroup label="EdDSA">
            <option value="EdDSA">EdDSA (Ed25519)</option>
          </optgroup>
          <optgroup label="Unsecured">
            <option value="none">none</option>
          </optgroup>
        </select>
      </label>
    {/if}

    <div class="toolbar-spacer"></div>

    {#if mode === "decode"}
      {#if decodeResult.decoded}
        <button type="button" class="btn btn-sm" onclick={editDecodedInEncode}>
          <Icon name="pencil" size={14} />
          <span>{t("jwt.editInEncode")}</span>
        </button>
      {/if}
      <button type="button" class="btn btn-sm" onclick={loadDecodeSample}>
        {t("common.sample")}
      </button>
      <button type="button" class="btn btn-sm" onclick={clearDecode}>
        {t("common.clear")}
      </button>
    {:else}
      <button type="button" class="btn btn-sm" onclick={loadEncodeSample}>
        {t("common.sample")}
      </button>
      <button type="button" class="btn btn-sm" onclick={clearEncode}>
        {t("common.clear")}
      </button>
    {/if}
  </div>

  {#if mode === "decode"}
    <!-- DECODE & VERIFY -->
    <div class="field-group">
      <div class="field-header">
        <span class="field-label">JWT Token</span>
        {#if decodeToken.trim()}
          <CopyButton text={decodeToken.trim()} />
        {/if}
      </div>
      <textarea
        class="textarea mono token-input"
        rows="4"
        placeholder={t("jwt.placeholder")}
        bind:value={decodeToken}
      ></textarea>
    </div>

    {#if decodeResult.error}
      <div class="alert alert-error mono" style="margin-top: 12px">{decodeResult.error}</div>
    {:else if decodeResult.decoded}
      {@const decoded = decodeResult.decoded}

      <div class="claims-bar">
        {#if decoded.alg}
          <span class="badge">{decoded.alg}</span>
        {/if}
        {#if decoded.isExpired !== null}
          <span class="badge" class:badge-danger={decoded.isExpired} class:badge-success={!decoded.isExpired}>
            {decoded.isExpired ? t("jwt.expired") : t("jwt.active")}
          </span>
        {/if}
        {#if decoded.isNotYetValid}
          <span class="badge badge-warn">{t("jwt.notYetValid")}</span>
        {/if}
        {#if decoded.iat !== null}
          <span class="claim-item"><strong>{t("jwt.issuedAt")}:</strong> {fmtUnix(decoded.iat)}</span>
        {/if}
        {#if decoded.exp !== null}
          <span class="claim-item"><strong>{t("jwt.expiresAt")}:</strong> {fmtUnix(decoded.exp)}</span>
        {/if}
        {#if decoded.nbf !== null}
          <span class="claim-item"><strong>{t("jwt.notBefore")}:</strong> {fmtUnix(decoded.nbf)}</span>
        {/if}
      </div>

      <div class="split-grid" style="margin-top: 14px">
        <div class="field-group">
          <div class="field-header">
            <span class="field-label">{t("jwt.header")}</span>
            <CopyButton text={decoded.headerJson} />
          </div>
          <textarea class="textarea mono json-area" rows="8" readonly value={decoded.headerJson}></textarea>
        </div>

        <div class="field-group">
          <div class="field-header">
            <span class="field-label">{t("jwt.payload")}</span>
            <CopyButton text={decoded.payloadJson} />
          </div>
          <textarea class="textarea mono json-area" rows="8" readonly value={decoded.payloadJson}></textarea>
        </div>
      </div>

      {#if decoded.signature}
        <div class="field-group" style="margin-top: 12px">
          <div class="field-header">
            <span class="field-label">{t("jwt.signature")}</span>
            <CopyButton text={decoded.signature} />
          </div>
          <input class="input mono" readonly value={decoded.signature} />
        </div>
      {/if}

      <!-- Signature Verification -->
      <div class="verify-card">
        <div class="verify-header">
          <span class="field-label">{t("jwt.verifySignature")}</span>
          {#if verifyState.status === "valid"}
            <span class="badge badge-success">{t("jwt.signatureValid")}</span>
          {:else if verifyState.status === "invalid"}
            <span class="badge badge-danger">{t("jwt.signatureInvalid")}</span>
          {:else if verifyState.status === "unsigned"}
            <span class="badge badge-warn">{t("jwt.unsigned")}</span>
          {/if}
        </div>

        {#if decoded.alg === "none"}
          <p class="hint-text">{t("jwt.noneHint")}</p>
        {:else if !isSupportedJwtAlgorithm(decoded.alg)}
          <p class="hint-text">{t("jwt.unsupportedAlg", { alg: decoded.alg || "?" })}</p>
        {:else if decodedAlgCategory === "hmac"}
          <div class="key-row">
            <input
              type="text"
              class="input mono"
              placeholder={t("jwt.verifySecretPlaceholder")}
              bind:value={verifyKey}
            />
            <div class="segmented fmt-seg">
              <button type="button" class:active={verifySecretFormat === "text"} onclick={() => (verifySecretFormat = "text")}>
                UTF-8
              </button>
              <button type="button" class:active={verifySecretFormat === "base64"} onclick={() => (verifySecretFormat = "base64")}>
                Base64
              </button>
              <button type="button" class:active={verifySecretFormat === "hex"} onclick={() => (verifySecretFormat = "hex")}>
                Hex
              </button>
            </div>
          </div>
        {:else}
          <textarea
            class="textarea mono key-area"
            rows="4"
            placeholder={t("jwt.verifyPublicKeyPlaceholder")}
            bind:value={verifyKey}
          ></textarea>
        {/if}

        {#if verifyState.status === "error"}
          <div class="alert alert-error mono" style="margin-top: 8px">{verifyState.message}</div>
        {/if}
      </div>
    {/if}
  {:else}
    <!-- ENCODE & SIGN -->
    <div class="split-grid">
      <div class="field-group">
        <div class="field-header">
          <span class="field-label">{t("jwt.header")}</span>
          <div class="header-actions">
            <button type="button" class="btn btn-sm" onclick={() => formatJsonField("header")}>
              {t("jwt.formatJson")}
            </button>
            <CopyButton text={encodeHeader} />
          </div>
        </div>
        <textarea class="textarea mono json-area" rows="8" bind:value={encodeHeader}></textarea>
      </div>

      <div class="field-group">
        <div class="field-header">
          <span class="field-label">{t("jwt.payload")}</span>
          <div class="header-actions">
            <button type="button" class="btn btn-sm" onclick={() => formatJsonField("payload")}>
              {t("jwt.formatJson")}
            </button>
            <CopyButton text={encodePayload} />
          </div>
        </div>
        <textarea class="textarea mono json-area" rows="8" bind:value={encodePayload}></textarea>
        <div class="quick-claims">
          <span class="hint-label">{t("jwt.quickClaims")}:</span>
          <button type="button" class="chip-btn" onclick={() => addPayloadClaim("iat")}>+ iat</button>
          <button type="button" class="chip-btn" onclick={() => addPayloadClaim("exp1h")}>+ exp (1h)</button>
          <button type="button" class="chip-btn" onclick={() => addPayloadClaim("exp24h")}>+ exp (24h)</button>
          <button type="button" class="chip-btn" onclick={() => addPayloadClaim("exp7d")}>+ exp (7d)</button>
          <button type="button" class="chip-btn" onclick={() => addPayloadClaim("jti")}>+ jti</button>
        </div>
      </div>
    </div>

    <!-- Signing Key / Secret -->
    <div class="verify-card">
      <div class="verify-header">
        <span class="field-label">
          {#if encodeAlg === "none"}
            {t("jwt.signature")}
          {:else if encodeAlgCategory === "hmac"}
            {t("jwt.secretKey")} ({encodeAlg})
          {:else}
            {t("jwt.privateKey")} ({encodeAlg})
          {/if}
        </span>

        {#if encodeAlgCategory === "hmac"}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => {
              encodeSecretFormat = "text";
              encodeSecret = generateRandomHmacSecret(32);
            }}
          >
            <Icon name="sparkles" size={14} />
            <span>{t("jwt.randomSecret")}</span>
          </button>
        {:else if encodeAlg !== "none"}
          <button type="button" class="btn btn-sm" disabled={generatingKey} onclick={onGenerateKeyPair}>
            <Icon name="key" size={14} />
            <span>{generatingKey ? t("jwt.generatingKey") : t("jwt.generateKeypair")}</span>
          </button>
        {/if}
      </div>

      {#if encodeAlg === "none"}
        <p class="hint-text">{t("jwt.noneEncodeHint")}</p>
      {:else if encodeAlgCategory === "hmac"}
        <div class="key-row">
          <input
            type="text"
            class="input mono"
            placeholder={t("jwt.secretPlaceholder")}
            bind:value={encodeSecret}
          />
          <div class="segmented fmt-seg">
            <button type="button" class:active={encodeSecretFormat === "text"} onclick={() => (encodeSecretFormat = "text")}>
              UTF-8
            </button>
            <button type="button" class:active={encodeSecretFormat === "base64"} onclick={() => (encodeSecretFormat = "base64")}>
              Base64
            </button>
            <button type="button" class:active={encodeSecretFormat === "hex"} onclick={() => (encodeSecretFormat = "hex")}>
              Hex
            </button>
          </div>
        </div>
      {:else}
        <textarea
          class="textarea mono key-area"
          rows="5"
          placeholder={t("jwt.privateKeyPlaceholder")}
          bind:value={encodePrivateKey}
        ></textarea>

        {#if keyGenError}
          <div class="alert alert-error mono" style="margin-top: 8px">{keyGenError}</div>
        {/if}

        {#if generatedPublicKey}
          <div class="field-group" style="margin-top: 10px">
            <div class="field-header">
              <span class="field-label">{t("jwt.generatedPublicKey")}</span>
              <CopyButton text={generatedPublicKey} />
            </div>
            <textarea class="textarea mono key-area" rows="4" readonly value={generatedPublicKey}></textarea>
          </div>
        {/if}
      {/if}
    </div>

    {#if encodeError}
      <div class="alert alert-error mono" style="margin-top: 12px">{encodeError}</div>
    {/if}

    <!-- Generated JWT Output -->
    <div class="field-group" style="margin-top: 14px">
      <div class="field-header">
        <span class="field-label">{t("jwt.encodedToken")}</span>
        <div class="header-actions">
          {#if encodedToken}
            <button type="button" class="btn btn-sm" onclick={sendEncodedToDecode}>
              <Icon name="arrow-right" size={14} />
              <span>{t("jwt.sendToDecode")}</span>
            </button>
            <CopyButton text={encodedToken} />
          {/if}
        </div>
      </div>
      <textarea
        class="textarea mono token-input"
        rows="4"
        readonly
        placeholder={t("jwt.encodedPlaceholder")}
        value={encodedToken}
      ></textarea>
    </div>
  {/if}
</div>

<style>
  .jwt-panel {
    display: flex;
    flex-direction: column;
  }

  .inline-option {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .alg-select {
    width: auto;
    min-width: 120px;
    padding: 5px 10px;
    font-size: 13px;
  }

  .token-input {
    min-height: 96px;
    word-break: break-all;
  }

  .json-area {
    min-height: 180px;
  }

  .key-area {
    min-height: 96px;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .claims-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 12px;
    margin-top: 14px;
    padding: 10px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 12.5px;
  }

  .claim-item {
    color: var(--text-secondary);
  }

  .verify-card {
    margin-top: 14px;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .verify-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 24px;
  }

  .key-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .key-row .input {
    flex: 1;
    min-width: 200px;
  }

  .fmt-seg {
    flex-shrink: 0;
  }

  .hint-text {
    margin: 0;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .quick-claims {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
  }

  .hint-label {
    font-size: 12px;
    color: var(--text-muted);
  }

  .chip-btn {
    padding: 2px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: 11.5px;
    transition:
      background 0.15s,
      color 0.15s,
      border-color 0.15s;
  }

  .chip-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
    border-color: var(--primary);
  }
</style>

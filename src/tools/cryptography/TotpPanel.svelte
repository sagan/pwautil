<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { readQueryEnum, readQueryInt, syncCryptoUrl } from "./url-state";
  import {
    buildOtpAuthUri,
    generateRandomTotpSecret,
    generateTotp,
    parseOtpAuthUri,
    type TotpAlgorithm,
    type TotpResult,
    type TotpSecretFormat,
  } from "./totp";

  const initSp = router.getQueryParams();
  let secret = $state("JBSWY3DPEHPK3PXP");
  let secretFormat = $state<TotpSecretFormat>(
    readQueryEnum(initSp, "secretFmt", ["base32", "hex", "text"] as const, "base32"),
  );
  let algorithm = $state<TotpAlgorithm>(readQueryEnum(initSp, "alg", ["SHA-1", "SHA-256", "SHA-512"] as const, "SHA-1"));
  let digits = $state<number>(readQueryInt(initSp, "digits", 6, 4, 10));
  let period = $state<number>(readQueryInt(initSp, "period", 30, 5, 300));

  let timeMode = $state<"now" | "custom">(readQueryEnum(initSp, "time", ["now", "custom"] as const, "now"));

  $effect(() => {
    syncCryptoUrl("totp", {
      alg: algorithm !== "SHA-1" ? algorithm : undefined,
      digits: digits !== 6 ? digits : undefined,
      period: period !== 30 ? period : undefined,
      secretFmt: secretFormat !== "base32" ? secretFormat : undefined,
      time: timeMode !== "now" ? timeMode : undefined,
    });
  });
  let nowMs = $state(Date.now());
  let customUnixSec = $state(Math.floor(Date.now() / 1000));
  let customDatetime = $state(toLocalDatetimeInput(Date.now()));

  let result = $state<TotpResult | null>(null);
  let error = $state("");
  let uriNotice = $state("");

  function toLocalDatetimeInput(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function onDatetimeChange(val: string) {
    customDatetime = val;
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) {
      customUnixSec = Math.floor(parsed / 1000);
    }
  }

  function onUnixChange(val: number) {
    customUnixSec = val;
    if (Number.isFinite(val)) {
      customDatetime = toLocalDatetimeInput(val * 1000);
    }
  }

  function setCustomToNow() {
    const now = Date.now();
    customUnixSec = Math.floor(now / 1000);
    customDatetime = toLocalDatetimeInput(now);
  }

  function handleSecretInput(val: string) {
    const parsed = parseOtpAuthUri(val);
    if (parsed) {
      secret = parsed.secret;
      secretFormat = "base32";
      if (parsed.algorithm) algorithm = parsed.algorithm;
      if (parsed.digits) digits = parsed.digits;
      if (parsed.period) period = parsed.period;
      uriNotice = t("crypto.totp.uriParsed");
      setTimeout(() => {
        uriNotice = "";
      }, 3000);
    } else {
      secret = val;
    }
  }

  function randomSecret() {
    secretFormat = "base32";
    secret = generateRandomTotpSecret(20);
  }

  function formatCode(code: string): string {
    if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
    if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
    return code;
  }

  // Live 1-second ticker when in "now" mode
  $effect(() => {
    if (timeMode !== "now") return;
    nowMs = Date.now();
    const id = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(id);
  });

  // Compute TOTP reactively
  $effect(() => {
    const s = secret;
    const fmt = secretFormat;
    const alg = algorithm;
    const dig = digits;
    const per = period;
    const ts = timeMode === "now" ? nowMs : customUnixSec * 1000;

    let cancelled = false;
    if (!s.trim()) {
      result = null;
      error = "";
      return;
    }

    (async () => {
      try {
        const res = await generateTotp({
          secret: s,
          secretFormat: fmt,
          algorithm: alg,
          digits: dig,
          period: per,
          timestampMs: ts,
        });
        if (!cancelled) {
          result = res;
          error = "";
        }
      } catch (e) {
        if (!cancelled) {
          result = null;
          error = e instanceof Error ? e.message : String(e);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  });

  let otpAuthUri = $derived(
    secretFormat === "base32" && secret.trim() && !error
      ? buildOtpAuthUri({ secretBase32: secret, algorithm, digits, period })
      : "",
  );
</script>

<div class="crypto-section">
  <div class="field-group">
    <div class="field-header">
      <div class="hdr-left">
        <span class="field-label">{t("crypto.totp.secret")}</span>
        {#if result}
          <span class="badge">{result.secretBytesLength} B</span>
        {/if}
        {#if uriNotice}
          <span class="badge badge-success">{uriNotice}</span>
        {/if}
      </div>
      <div class="hdr-right">
        <button type="button" class="btn btn-sm" onclick={randomSecret}>
          <Icon name="sparkles" size={12} />
          <span>{t("crypto.totp.randomSecret")}</span>
        </button>
        <div class="segmented mini-seg">
          <button type="button" class:active={secretFormat === "base32"} onclick={() => (secretFormat = "base32")}>
            Base32
          </button>
          <button type="button" class:active={secretFormat === "hex"} onclick={() => (secretFormat = "hex")}>
            Hex
          </button>
          <button type="button" class:active={secretFormat === "text"} onclick={() => (secretFormat = "text")}>
            {t("crypto.fmt.text")}
          </button>
        </div>
      </div>
    </div>
    <input
      type="search"
      class="input mono"
      placeholder={t("crypto.totp.secretPlaceholder")}
      value={secret}
      oninput={(e) => handleSecretInput((e.currentTarget as HTMLInputElement).value)}
    />
  </div>

  <div class="totp-params">
    <label class="param-item">
      <span class="field-label">{t("crypto.totp.algorithm")}</span>
      <select class="select" bind:value={algorithm}>
        <option value="SHA-1">SHA-1 (RFC 6238)</option>
        <option value="SHA-256">SHA-256</option>
        <option value="SHA-512">SHA-512</option>
      </select>
    </label>

    <label class="param-item">
      <span class="field-label">{t("crypto.totp.digits")}</span>
      <select class="select" bind:value={digits}>
        <option value={6}>6</option>
        <option value={7}>7</option>
        <option value={8}>8</option>
      </select>
    </label>

    <label class="param-item">
      <span class="field-label">{t("crypto.totp.period")}</span>
      <input type="number" class="input mono" min="1" max="3600" bind:value={period} />
    </label>
  </div>

  <div class="time-card">
    <div class="field-header">
      <span class="field-label">{t("crypto.totp.timeSource")}</span>
      <div class="segmented mini-seg">
        <button type="button" class:active={timeMode === "now"} onclick={() => (timeMode = "now")}>
          <Icon name="clock" size={13} />
          <span>{t("crypto.totp.currentTime")}</span>
        </button>
        <button
          type="button"
          class:active={timeMode === "custom"}
          onclick={() => {
            timeMode = "custom";
            setCustomToNow();
          }}
        >
          {t("crypto.totp.customTime")}
        </button>
      </div>
    </div>

    {#if timeMode === "now"}
      <div class="now-info mono">
        <span>{new Date(nowMs).toLocaleString()}</span>
        <span class="badge">Unix: {Math.floor(nowMs / 1000)}</span>
      </div>
    {:else}
      <div class="custom-time-grid">
        <label class="param-item">
          <span class="field-label">{t("crypto.totp.dateTime")}</span>
          <input
            type="datetime-local"
            step="1"
            class="input mono"
            value={customDatetime}
            oninput={(e) => onDatetimeChange((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <label class="param-item">
          <span class="field-label">{t("crypto.totp.unixSeconds")}</span>
          <div class="unix-row">
            <input
              type="number"
              class="input mono"
              value={customUnixSec}
              oninput={(e) => onUnixChange(Number((e.currentTarget as HTMLInputElement).value))}
            />
            <button type="button" class="btn btn-sm" onclick={setCustomToNow}>
              {t("crypto.totp.now")}
            </button>
          </div>
        </label>
      </div>
    {/if}
  </div>

  {#if error}
    <div class="alert alert-error mono">{error}</div>
  {:else if result}
    <div class="totp-display">
      <div class="totp-main-row">
        <div class="totp-code mono">{formatCode(result.code)}</div>
        <CopyButton text={result.code} />
      </div>

      <div class="progress-track">
        <div
          class="progress-fill"
          class:low={result.remainingSeconds <= 5}
          style="width: {Math.round(result.progress * 100)}%"
        ></div>
      </div>

      <div class="totp-meta">
        <span>
          {t("crypto.totp.remaining")}: <strong class="mono">{result.remainingSeconds}s</strong> / {result.period}s
        </span>
        <span class="mono">Counter: {result.counter}</span>
      </div>

      <div class="adjacent-codes">
        <div class="adj-card">
          <span class="adj-label">{t("crypto.totp.prevCode")}</span>
          <div class="adj-val-row">
            <span class="mono adj-code">{formatCode(result.prevCode)}</span>
            <CopyButton text={result.prevCode} />
          </div>
        </div>
        <div class="adj-card">
          <span class="adj-label">{t("crypto.totp.nextCode")}</span>
          <div class="adj-val-row">
            <span class="mono adj-code">{formatCode(result.nextCode)}</span>
            <CopyButton text={result.nextCode} />
          </div>
        </div>
      </div>
    </div>

    {#if otpAuthUri}
      <div class="uri-row">
        <span class="field-label">otpauth URI</span>
        <code class="mono uri-text">{otpAuthUri}</code>
        <CopyButton text={otpAuthUri} />
      </div>
    {/if}
  {/if}
</div>

<style>
  .crypto-section {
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

  .mini-seg button {
    padding: 3px 8px;
    font-size: 12px;
  }

  .totp-params {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
  }

  @media (max-width: 640px) {
    .totp-params {
      grid-template-columns: 1fr;
    }
  }

  .param-item {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .time-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .now-info {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .custom-time-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  @media (max-width: 640px) {
    .custom-time-grid {
      grid-template-columns: 1fr;
    }
  }

  .unix-row {
    display: flex;
    gap: 6px;
  }

  .totp-display {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .totp-main-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .totp-code {
    font-size: 38px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--primary);
    line-height: 1.1;
  }

  .progress-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.35s linear;
  }

  .progress-fill.low {
    background: var(--danger);
  }

  .totp-meta {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .adjacent-codes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  @media (max-width: 520px) {
    .adjacent-codes {
      grid-template-columns: 1fr;
    }
  }

  .adj-card {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .adj-label {
    font-size: 11px;
    color: var(--text-muted);
  }

  .adj-val-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .adj-code {
    font-size: 16px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .uri-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 12px;
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
  }

  .uri-text {
    flex: 1;
    min-width: 180px;
    font-size: 12px;
    color: var(--text-secondary);
    word-break: break-all;
  }
</style>

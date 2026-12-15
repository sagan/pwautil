<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { bytesToHex, randomBytes } from "./bytes";
  import { readQueryEnum, readQueryInt, syncCryptoUrl } from "./url-state";
  import {
    parsePasswordHash,
    type BcryptVersion,
    type HashComputeResult,
    type HashVerifyResult,
    type ParsedHashInfo,
    type PasswordHashAlgorithm,
    type PasswordHashOptions,
  } from "./password-hash";
  import { passwordHashClient } from "./password-hash-client";

  type Mode = "hash" | "verify";

  const ALL_PWHASH_ALGOS: readonly PasswordHashAlgorithm[] = [
    "argon2id",
    "argon2i",
    "argon2d",
    "bcrypt",
    "yescrypt",
    "scrypt",
    "sha512crypt",
    "sha256crypt",
    "md5crypt",
    "apr1",
    "pbkdf2-sha256",
    "pbkdf2-sha512",
    "django-pbkdf2-sha256",
    "django-pbkdf2-sha512",
  ] as const;

  const QUICK_ALGOS: { id: PasswordHashAlgorithm; label: string }[] = [
    { id: "argon2id", label: "Argon2id" },
    { id: "bcrypt", label: "bcrypt" },
    { id: "yescrypt", label: "yescrypt ($y$)" },
    { id: "scrypt", label: "scrypt" },
    { id: "sha512crypt", label: "SHA-512 ($6$)" },
  ];

  const initSp = router.getQueryParams();
  const initAlg = readQueryEnum(initSp, "alg", ALL_PWHASH_ALGOS, "argon2id");
  let mode = $state<Mode>(readQueryEnum(initSp, "mode", ["hash", "verify"] as const, "hash"));
  let algorithm = $state<PasswordHashAlgorithm>(initAlg);

  // Shared / Compute inputs
  let password = $state("");
  let showPassword = $state(false);
  let customSalt = $state("");
  let saltEncoding = $state<"utf8" | "hex" | "base64">(
    readQueryEnum(initSp, "saltEnc", ["utf8", "hex", "base64"] as const, "utf8"),
  );

  // Argon2 params
  let argon2MemoryKiB = $state(readQueryInt(initSp, "mem", 19456, 8, 524288));
  let argon2Iterations = $state(readQueryInt(initSp, "iter", 2, 1, 100));
  let argon2Parallelism = $state(readQueryInt(initSp, "par", 1, 1, 16));
  let argon2HashLength = $state(readQueryInt(initSp, "len", 32, 16, 128));

  // bcrypt params
  let bcryptVersion = $state<BcryptVersion>(readQueryEnum(initSp, "ver", ["2b", "2a", "2y"] as const, "2b"));
  let bcryptCost = $state(readQueryInt(initSp, "cost", 10, 4, 31));

  // yescrypt params
  let yescryptNLog2 = $state(readQueryInt(initSp, "n", 12, 4, 18));
  let yescryptR = $state(readQueryInt(initSp, "r", 32, 1, 128));
  let yescryptP = $state(readQueryInt(initSp, "p", 1, 1, 16));
  let yescryptT = $state(readQueryInt(initSp, "t", 0, 0, 16));

  // scrypt params
  let scryptNLog2 = $state(readQueryInt(initSp, "n", 14, 4, 18));
  let scryptR = $state(readQueryInt(initSp, "r", 8, 1, 64));
  let scryptP = $state(readQueryInt(initSp, "p", 1, 1, 16));
  let scryptHashLength = $state(readQueryInt(initSp, "len", 32, 16, 128));

  // SHA-crypt params
  let shaCryptRounds = $state(readQueryInt(initSp, "rounds", 5000, 1000, 999999999));

  // PBKDF2 params
  const defaultPbkdf2Iter = initAlg === "pbkdf2-sha512" || initAlg === "django-pbkdf2-sha512" ? 210000 : 600000;
  const defaultPbkdf2Len = initAlg === "pbkdf2-sha512" || initAlg === "django-pbkdf2-sha512" ? 64 : 32;
  let pbkdf2Iterations = $state(readQueryInt(initSp, "iter", defaultPbkdf2Iter, 1000, 10000000));
  let pbkdf2HashLength = $state(readQueryInt(initSp, "len", defaultPbkdf2Len, 16, 128));

  $effect(() => {
    const p: Record<string, string | number | boolean | undefined> = {
      mode: mode !== "hash" ? mode : undefined,
    };
    if (mode === "hash") {
      if (algorithm !== "argon2id") p.alg = algorithm;
      if (algorithm === "argon2id" || algorithm === "argon2i" || algorithm === "argon2d") {
        if (argon2MemoryKiB !== 19456) p.mem = argon2MemoryKiB;
        if (argon2Iterations !== 2) p.iter = argon2Iterations;
        if (argon2Parallelism !== 1) p.par = argon2Parallelism;
        if (argon2HashLength !== 32) p.len = argon2HashLength;
      } else if (algorithm === "bcrypt") {
        if (bcryptVersion !== "2b") p.ver = bcryptVersion;
        if (bcryptCost !== 10) p.cost = bcryptCost;
      } else if (algorithm === "yescrypt") {
        if (yescryptNLog2 !== 12) p.n = yescryptNLog2;
        if (yescryptR !== 32) p.r = yescryptR;
        if (yescryptP !== 1) p.p = yescryptP;
        if (yescryptT !== 0) p.t = yescryptT;
      } else if (algorithm === "scrypt") {
        if (scryptNLog2 !== 14) p.n = scryptNLog2;
        if (scryptR !== 8) p.r = scryptR;
        if (scryptP !== 1) p.p = scryptP;
        if (scryptHashLength !== 32) p.len = scryptHashLength;
      } else if (algorithm === "sha512crypt" || algorithm === "sha256crypt") {
        if (shaCryptRounds !== 5000) p.rounds = shaCryptRounds;
      } else if (algorithm !== "md5crypt" && algorithm !== "apr1") {
        const defIter = algorithm === "pbkdf2-sha512" || algorithm === "django-pbkdf2-sha512" ? 210000 : 600000;
        const defLen = algorithm === "pbkdf2-sha512" || algorithm === "django-pbkdf2-sha512" ? 64 : 32;
        if (pbkdf2Iterations !== defIter) p.iter = pbkdf2Iterations;
        if ((algorithm === "pbkdf2-sha256" || algorithm === "pbkdf2-sha512") && pbkdf2HashLength !== defLen) {
          p.len = pbkdf2HashLength;
        }
      }
    }
    syncCryptoUrl("pwhash", p);
  });

  // Verify inputs
  let verifyHashInput = $state("");
  let verifyPasswordInput = $state("");
  let showVerifyPassword = $state(false);

  // Execution state
  let busy = $state(false);
  let error = $state("");
  let computeResult = $state<HashComputeResult | null>(null);
  let verifyResult = $state<HashVerifyResult | null>(null);

  const textEncoder = new TextEncoder();

  let passwordByteLength = $derived(textEncoder.encode(password).length);

  let usesBinarySalt = $derived(
    algorithm === "argon2id" ||
      algorithm === "argon2i" ||
      algorithm === "argon2d" ||
      algorithm === "bcrypt" ||
      algorithm === "yescrypt" ||
      algorithm === "scrypt" ||
      algorithm === "pbkdf2-sha256" ||
      algorithm === "pbkdf2-sha512",
  );

  let isLegacyAlgo = $derived(algorithm === "md5crypt" || algorithm === "apr1");

  let yescryptEstimatedMem = $derived(formatMemoryBytes(128 * 2 ** yescryptNLog2 * yescryptR));
  let scryptEstimatedMem = $derived(formatMemoryBytes(128 * 2 ** scryptNLog2 * scryptR));

  let liveParsedVerifyHash = $derived<ParsedHashInfo | null>(parsePasswordHash(verifyHashInput));

  function formatMemoryBytes(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KiB`;
    return `${bytes} B`;
  }

  function onAlgorithmChange(next: PasswordHashAlgorithm) {
    algorithm = next;
    computeResult = null;
    error = "";
    if (next === "pbkdf2-sha512" || next === "django-pbkdf2-sha512") {
      pbkdf2Iterations = 210000;
      pbkdf2HashLength = 64;
    } else if (next === "pbkdf2-sha256" || next === "django-pbkdf2-sha256") {
      pbkdf2Iterations = 600000;
      pbkdf2HashLength = 32;
    }
  }

  function generateRandomSaltInput() {
    if (usesBinarySalt) {
      saltEncoding = "hex";
      customSalt = bytesToHex(randomBytes(16));
    } else if (algorithm === "sha512crypt" || algorithm === "sha256crypt") {
      const alphabet = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
      const bytes = randomBytes(16);
      customSalt = Array.from(bytes, (b) => alphabet[b & 63]).join("");
    } else if (algorithm === "md5crypt" || algorithm === "apr1") {
      const alphabet = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
      const bytes = randomBytes(8);
      customSalt = Array.from(bytes, (b) => alphabet[b & 63]).join("");
    } else {
      const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      const bytes = randomBytes(22);
      customSalt = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
    }
  }

  async function runCompute() {
    error = "";
    computeResult = null;
    busy = true;
    try {
      const options: PasswordHashOptions = {
        algorithm,
        password,
        salt: customSalt.trim() || undefined,
        saltEncoding,
        argon2MemoryKiB,
        argon2Iterations,
        argon2Parallelism,
        argon2HashLength,
        bcryptVersion,
        bcryptCost,
        yescryptNLog2,
        yescryptR,
        yescryptP,
        yescryptT,
        scryptNLog2,
        scryptR,
        scryptP,
        scryptHashLength,
        shaCryptRounds,
        pbkdf2Iterations,
        pbkdf2HashLength,
      };
      const res = await passwordHashClient.compute(options);
      computeResult = res;
      historyStore.recordDebounced("cryptography", {
        summary: `${t("crypto.tab.pwhash")} · ${algorithm}`,
        inputPreview: `(${passwordByteLength} bytes)`,
        outputPreview: res.hash.slice(0, 120),
        params: { tab: "pwhash" },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg !== "Cancelled") {
        error = msg;
      }
    } finally {
      busy = false;
    }
  }

  async function runVerify() {
    error = "";
    verifyResult = null;
    if (!verifyHashInput.trim()) {
      error = t("crypto.pwhash.errEmptyHash");
      return;
    }
    busy = true;
    try {
      const res = await passwordHashClient.verify(verifyPasswordInput, verifyHashInput);
      verifyResult = res;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg !== "Cancelled") {
        error = msg;
      }
    } finally {
      busy = false;
    }
  }

  function cancelOperation() {
    passwordHashClient.cancelAll("Cancelled");
    busy = false;
  }

  function sendToVerify() {
    if (!computeResult) return;
    verifyHashInput = computeResult.hash;
    verifyPasswordInput = password;
    verifyResult = null;
    error = "";
    mode = "verify";
  }

  function loadSample() {
    error = "";
    if (mode === "hash") {
      password = "correct-horse-battery-staple";
      customSalt = "";
      computeResult = null;
      void runCompute();
    } else {
      verifyPasswordInput = "s3cr3t!Pass@2026";
      verifyHashInput = "$y$j9T$lP3UPoJopZfqMLOUBM.Si/$BXr/6hv5aLgrW2cqxq72qGLIvlAyU44rH7gOA992a92";
      verifyResult = null;
      void runVerify();
    }
  }

  function clearAll() {
    error = "";
    if (mode === "hash") {
      password = "";
      customSalt = "";
      computeResult = null;
    } else {
      verifyHashInput = "";
      verifyPasswordInput = "";
      verifyResult = null;
    }
  }

  function formatParamEntries(params: Record<string, string | number>): [string, string][] {
    return Object.entries(params).map(([k, v]) => [k, String(v)]);
  }
</script>

<div class="crypto-section">
  <div class="toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={mode === "hash"}
        onclick={() => {
          mode = "hash";
          error = "";
        }}
      >
        <Icon name="shield" size={14} />
        <span>{t("crypto.pwhash.modeHash")}</span>
      </button>
      <button
        type="button"
        class:active={mode === "verify"}
        onclick={() => {
          mode = "verify";
          error = "";
        }}
      >
        <Icon name="check" size={14} />
        <span>{t("crypto.pwhash.modeVerify")}</span>
      </button>
    </div>

    <div class="spacer"></div>

    <button type="button" class="btn btn-sm" onclick={loadSample} disabled={busy}>
      <Icon name="sparkles" size={14} />
      <span>{t("common.sample")}</span>
    </button>
    <button type="button" class="btn btn-sm" onclick={clearAll} disabled={busy}>
      <Icon name="trash" size={14} />
      <span>{t("common.clear")}</span>
    </button>
  </div>

  {#if mode === "hash"}
    <div class="algo-bar">
      <div class="algo-chips">
        {#each QUICK_ALGOS as item (item.id)}
          <button
            type="button"
            class="chip-btn"
            class:active={algorithm === item.id}
            onclick={() => onAlgorithmChange(item.id)}
          >
            {item.label}
          </button>
        {/each}
      </div>

      <label class="inline-opt algo-select-wrap">
        <span>{t("crypto.pwhash.allAlgorithms")}</span>
        <select
          class="select opt-select"
          value={algorithm}
          onchange={(e) => onAlgorithmChange((e.currentTarget as HTMLSelectElement).value as PasswordHashAlgorithm)}
        >
          <optgroup label={t("crypto.pwhash.groupModern")}>
            <option value="argon2id">Argon2id ($argon2id$)</option>
            <option value="argon2i">Argon2i ($argon2i$)</option>
            <option value="argon2d">Argon2d ($argon2d$)</option>
            <option value="yescrypt">yescrypt ($y$ · Linux /etc/shadow)</option>
            <option value="bcrypt">bcrypt ($2b$ / $2a$ / $2y$)</option>
            <option value="scrypt">scrypt ($scrypt$)</option>
          </optgroup>
          <optgroup label={t("crypto.pwhash.groupShadow")}>
            <option value="sha512crypt">SHA-512 crypt ($6$)</option>
            <option value="sha256crypt">SHA-256 crypt ($5$)</option>
            <option value="md5crypt">MD5 crypt ($1$)</option>
            <option value="apr1">Apache APR1 ($apr1$)</option>
          </optgroup>
          <optgroup label={t("crypto.pwhash.groupPbkdf2")}>
            <option value="pbkdf2-sha256">PBKDF2-SHA256 ($pbkdf2-sha256$)</option>
            <option value="pbkdf2-sha512">PBKDF2-SHA512 ($pbkdf2-sha512$)</option>
            <option value="django-pbkdf2-sha256">Django PBKDF2-SHA256 (pbkdf2_sha256$)</option>
            <option value="django-pbkdf2-sha512">Django PBKDF2-SHA512 (pbkdf2_sha512$)</option>
          </optgroup>
        </select>
      </label>
    </div>

    {#if isLegacyAlgo}
      <div class="warn-banner">
        <Icon name="info" size={14} />
        <span>{t("crypto.pwhash.legacyWarning")}</span>
      </div>
    {/if}

    <div class="field-block">
      <div class="field-header">
        <label class="field-label" for="pwhash-password">{t("crypto.pwhash.password")}</label>
        <span class="meta-hint">
          {passwordByteLength} B
          {#if algorithm === "bcrypt" && passwordByteLength > 72}
            <span class="warn-text">· {t("crypto.pwhash.bcrypt72Limit")}</span>
          {/if}
        </span>
      </div>
      <div class="pw-input-row">
        <input
          id="pwhash-password"
          class="input mono"
          type={showPassword ? "text" : "password"}
          bind:value={password}
          placeholder={t("crypto.pwhash.passwordPlaceholder")}
          autocomplete="off"
          spellcheck="false"
          onkeydown={(e) => {
            if (e.key === "Enter" && !busy) void runCompute();
          }}
        />
        <button
          type="button"
          class="btn btn-sm icon-toggle"
          title={showPassword ? t("crypto.pwhash.hidePassword") : t("crypto.pwhash.showPassword")}
          onclick={() => (showPassword = !showPassword)}
        >
          <Icon name={showPassword ? "eye-off" : "eye"} size={15} />
        </button>
      </div>
    </div>

    <!-- Algorithm Parameters -->
    <div class="params-card">
      <div class="params-title">{t("crypto.pwhash.parameters")}</div>
      <div class="params-grid">
        {#if algorithm === "argon2id" || algorithm === "argon2i" || algorithm === "argon2d"}
          <label class="param-field">
            <span>{t("crypto.pwhash.memoryKiB")}</span>
            <input class="input mono" type="number" min="8" max="524288" step="1024" bind:value={argon2MemoryKiB} />
            <small>{formatMemoryBytes(argon2MemoryKiB * 1024)}</small>
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.iterations")} (t)</span>
            <input class="input mono" type="number" min="1" max="100" bind:value={argon2Iterations} />
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.parallelism")} (p)</span>
            <input class="input mono" type="number" min="1" max="16" bind:value={argon2Parallelism} />
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.hashLength")}</span>
            <input class="input mono" type="number" min="16" max="128" bind:value={argon2HashLength} />
          </label>
        {:else if algorithm === "bcrypt"}
          <label class="param-field">
            <span>{t("crypto.pwhash.version")}</span>
            <select class="select" bind:value={bcryptVersion}>
              <option value="2b">$2b$ (Standard)</option>
              <option value="2a">$2a$ (Legacy)</option>
              <option value="2y">$2y$ (PHP / crypt_blowfish)</option>
            </select>
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.costFactor")} (4–31)</span>
            <input class="input mono" type="number" min="4" max="31" bind:value={bcryptCost} />
            <small>2^{bcryptCost} rounds</small>
          </label>
        {:else if algorithm === "yescrypt"}
          <label class="param-field">
            <span>N = 2^k (k)</span>
            <input class="input mono" type="number" min="4" max="18" bind:value={yescryptNLog2} />
            <small>N = {(2 ** yescryptNLog2).toLocaleString()}</small>
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.blockSize")} (r)</span>
            <input class="input mono" type="number" min="1" max="128" bind:value={yescryptR} />
            <small>~{yescryptEstimatedMem}</small>
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.parallelism")} (p)</span>
            <input class="input mono" type="number" min="1" max="16" bind:value={yescryptP} />
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.timeFactor")} (t)</span>
            <input class="input mono" type="number" min="0" max="16" bind:value={yescryptT} />
          </label>
        {:else if algorithm === "scrypt"}
          <label class="param-field">
            <span>N = 2^ln (ln)</span>
            <input class="input mono" type="number" min="4" max="18" bind:value={scryptNLog2} />
            <small>N = {(2 ** scryptNLog2).toLocaleString()}</small>
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.blockSize")} (r)</span>
            <input class="input mono" type="number" min="1" max="64" bind:value={scryptR} />
            <small>~{scryptEstimatedMem}</small>
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.parallelism")} (p)</span>
            <input class="input mono" type="number" min="1" max="16" bind:value={scryptP} />
          </label>
          <label class="param-field">
            <span>{t("crypto.pwhash.hashLength")}</span>
            <input class="input mono" type="number" min="16" max="128" bind:value={scryptHashLength} />
          </label>
        {:else if algorithm === "sha512crypt" || algorithm === "sha256crypt"}
          <label class="param-field">
            <span>{t("crypto.pwhash.rounds")}</span>
            <input class="input mono" type="number" min="1000" max="999999999" step="1000" bind:value={shaCryptRounds} />
            <small>{t("crypto.pwhash.defaultRounds5000")}</small>
          </label>
        {:else if algorithm === "md5crypt" || algorithm === "apr1"}
          <div class="param-note">{t("crypto.pwhash.fixedRounds1000")}</div>
        {:else}
          <label class="param-field">
            <span>{t("crypto.pwhash.iterations")}</span>
            <input
              class="input mono"
              type="number"
              min="1000"
              max="10000000"
              step="10000"
              bind:value={pbkdf2Iterations}
            />
          </label>
          {#if algorithm === "pbkdf2-sha256" || algorithm === "pbkdf2-sha512"}
            <label class="param-field">
              <span>{t("crypto.pwhash.hashLength")}</span>
              <input class="input mono" type="number" min="16" max="128" bind:value={pbkdf2HashLength} />
            </label>
          {/if}
        {/if}
      </div>

      <!-- Optional Salt -->
      <div class="salt-row">
        <div class="field-header">
          <label class="field-label" for="pwhash-salt">{t("crypto.pwhash.saltOptional")}</label>
          <div class="salt-actions">
            {#if usesBinarySalt}
              <div class="segmented mini-seg">
                <button
                  type="button"
                  class:active={saltEncoding === "utf8"}
                  onclick={() => (saltEncoding = "utf8")}
                >
                  UTF-8
                </button>
                <button
                  type="button"
                  class:active={saltEncoding === "hex"}
                  onclick={() => (saltEncoding = "hex")}
                >
                  Hex
                </button>
                <button
                  type="button"
                  class:active={saltEncoding === "base64"}
                  onclick={() => (saltEncoding = "base64")}
                >
                  Base64
                </button>
              </div>
            {/if}
            <button type="button" class="btn btn-sm" onclick={generateRandomSaltInput}>
              <Icon name="refresh" size={13} />
              <span>{t("crypto.generateRandom")}</span>
            </button>
          </div>
        </div>
        <input
          id="pwhash-salt"
          class="input mono"
          type="text"
          bind:value={customSalt}
          placeholder={algorithm === "bcrypt"
            ? t("crypto.pwhash.saltPlaceholderBcrypt")
            : t("crypto.pwhash.saltPlaceholder")}
          autocomplete="off"
          spellcheck="false"
        />
      </div>
    </div>

    <div class="action-bar">
      <button type="button" class="btn btn-primary" onclick={runCompute} disabled={busy}>
        <Icon name="zap" size={15} />
        <span>{busy ? t("crypto.pwhash.computing") : t("crypto.pwhash.runCompute")}</span>
      </button>

      {#if busy}
        <button type="button" class="btn btn-sm" onclick={cancelOperation}>
          <Icon name="x" size={14} />
          <span>{t("crypto.pwhash.cancel")}</span>
        </button>
      {/if}

      {#if computeResult}
        <button type="button" class="btn btn-sm" onclick={sendToVerify}>
          <Icon name="arrow-right" size={14} />
          <span>{t("crypto.pwhash.sendToVerify")}</span>
        </button>
      {/if}
    </div>

    {#if error}
      <div class="error-banner">{error}</div>
    {/if}

    {#if computeResult}
      <div class="output-card">
        <div class="field-header">
          <div class="out-meta">
            <span class="field-label">{t("crypto.pwhash.resultHash")}</span>
            <span class="badge badge-success">{computeResult.elapsedMs} ms</span>
            {#if computeResult.parsed}
              <span class="badge">{computeResult.parsed.format}</span>
            {/if}
          </div>
          <div class="out-actions">
            <CopyButton text={computeResult.hash} />
          </div>
        </div>

        {#if computeResult.warning}
          <div class="warn-banner">
            <Icon name="info" size={14} />
            <span>{computeResult.warning}</span>
          </div>
        {/if}

        <textarea class="textarea mono hash-output" rows="3" readonly value={computeResult.hash}></textarea>

        {#if computeResult.parsed}
          <div class="parsed-box">
            <div class="parsed-title">{t("crypto.pwhash.parsedBreakdown")}</div>
            <div class="parsed-grid">
              <div class="parsed-item">
                <span class="parsed-key">{t("crypto.pwhash.algorithm")}</span>
                <span class="parsed-val mono">{computeResult.parsed.algorithm}</span>
              </div>
              {#each formatParamEntries(computeResult.parsed.params) as [k, v] (k)}
                <div class="parsed-item">
                  <span class="parsed-key">{k}</span>
                  <span class="parsed-val mono">{v}</span>
                </div>
              {/each}
              <div class="parsed-item parsed-wide">
                <span class="parsed-key">Salt</span>
                <span class="parsed-val mono">{computeResult.parsed.salt}</span>
              </div>
            </div>
          </div>
        {/if}
      </div>
    {/if}
  {:else}
    <!-- VERIFY MODE -->
    <div class="field-block">
      <div class="field-header">
        <label class="field-label" for="pwhash-verify-hash">{t("crypto.pwhash.hashToVerify")}</label>
        {#if verifyHashInput.trim()}
          {#if liveParsedVerifyHash}
            <span class="badge badge-success">{liveParsedVerifyHash.algorithm}</span>
          {:else}
            <span class="badge badge-error">{t("crypto.pwhash.unknownFormat")}</span>
          {/if}
        {/if}
      </div>
      <textarea
        id="pwhash-verify-hash"
        class="textarea mono"
        rows="3"
        style="min-height: 82px"
        bind:value={verifyHashInput}
        oninput={() => {
          verifyResult = null;
          error = "";
        }}
        placeholder="$y$j9T$... / $2b$10$... / $argon2id$v=19$... / $6$... / pbkdf2_sha256$..."
        spellcheck="false"
      ></textarea>
    </div>

    {#if liveParsedVerifyHash}
      <div class="parsed-box">
        <div class="parsed-title">
          {t("crypto.pwhash.detectedFormat")}: {liveParsedVerifyHash.format}
        </div>
        <div class="parsed-grid">
          <div class="parsed-item">
            <span class="parsed-key">{t("crypto.pwhash.algorithm")}</span>
            <span class="parsed-val mono">{liveParsedVerifyHash.algorithm}</span>
          </div>
          {#each formatParamEntries(liveParsedVerifyHash.params) as [k, v] (k)}
            <div class="parsed-item">
              <span class="parsed-key">{k}</span>
              <span class="parsed-val mono">{v}</span>
            </div>
          {/each}
          <div class="parsed-item parsed-wide">
            <span class="parsed-key">Salt</span>
            <span class="parsed-val mono">{liveParsedVerifyHash.salt}</span>
          </div>
        </div>
      </div>
    {/if}

    <div class="field-block">
      <div class="field-header">
        <label class="field-label" for="pwhash-verify-pw">{t("crypto.pwhash.plaintextPassword")}</label>
      </div>
      <div class="pw-input-row">
        <input
          id="pwhash-verify-pw"
          class="input mono"
          type={showVerifyPassword ? "text" : "password"}
          bind:value={verifyPasswordInput}
          oninput={() => {
            verifyResult = null;
          }}
          placeholder={t("crypto.pwhash.passwordPlaceholder")}
          autocomplete="off"
          spellcheck="false"
          onkeydown={(e) => {
            if (e.key === "Enter" && !busy) void runVerify();
          }}
        />
        <button
          type="button"
          class="btn btn-sm icon-toggle"
          title={showVerifyPassword ? t("crypto.pwhash.hidePassword") : t("crypto.pwhash.showPassword")}
          onclick={() => (showVerifyPassword = !showVerifyPassword)}
        >
          <Icon name={showVerifyPassword ? "eye-off" : "eye"} size={15} />
        </button>
      </div>
    </div>

    <div class="action-bar">
      <button type="button" class="btn btn-primary" onclick={runVerify} disabled={busy || !verifyHashInput.trim()}>
        <Icon name="check" size={15} />
        <span>{busy ? t("crypto.pwhash.verifying") : t("crypto.pwhash.runVerify")}</span>
      </button>

      {#if busy}
        <button type="button" class="btn btn-sm" onclick={cancelOperation}>
          <Icon name="x" size={14} />
          <span>{t("crypto.pwhash.cancel")}</span>
        </button>
      {/if}
    </div>

    {#if error}
      <div class="error-banner">{error}</div>
    {/if}

    {#if verifyResult}
      <div class="verify-banner" class:valid={verifyResult.valid} class:invalid={!verifyResult.valid}>
        <div class="verify-status">
          <Icon name={verifyResult.valid ? "check" : "x"} size={18} />
          <strong>
            {verifyResult.valid ? t("crypto.pwhash.matchSuccess") : t("crypto.pwhash.matchFail")}
          </strong>
        </div>
        <div class="verify-meta">
          {#if verifyResult.parsed}
            <span>{verifyResult.parsed.algorithm}</span>
            <span>·</span>
          {/if}
          <span>{verifyResult.elapsedMs} ms</span>
        </div>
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

  .spacer {
    flex: 1;
  }

  .algo-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .algo-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip-btn {
    padding: 5px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .chip-btn:hover {
    border-color: var(--accent);
    color: var(--text-primary);
  }

  .chip-btn.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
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

  .field-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .meta-hint {
    font-size: 12px;
    color: var(--text-tertiary);
  }

  .warn-text {
    color: var(--warning);
    font-weight: 500;
  }

  .pw-input-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .pw-input-row .input {
    flex: 1;
  }

  .icon-toggle {
    flex-shrink: 0;
    padding: 7px 10px;
  }

  .params-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
  }

  .params-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .params-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(155px, 1fr));
    gap: 10px;
  }

  .param-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .param-field small {
    font-size: 11px;
    color: var(--text-tertiary);
  }

  .param-note {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .salt-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .salt-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .mini-seg button {
    padding: 2px 7px;
    font-size: 11px;
  }

  .action-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .warn-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 12px;
  }

  .error-banner {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft, rgba(239, 68, 68, 0.12));
    color: var(--danger, #ef4444);
    font-size: 13px;
  }

  .output-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .out-meta,
  .out-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .hash-output {
    min-height: 76px;
    word-break: break-all;
  }

  .parsed-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .parsed-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .parsed-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 8px 12px;
  }

  .parsed-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .parsed-wide {
    grid-column: 1 / -1;
  }

  .parsed-key {
    font-size: 11px;
    color: var(--text-tertiary);
  }

  .parsed-val {
    font-size: 12px;
    color: var(--text-primary);
    word-break: break-all;
  }

  .verify-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 14px 16px;
    border-radius: var(--radius-md);
    border: 1px solid transparent;
  }

  .verify-banner.valid {
    background: var(--success-soft, rgba(34, 197, 94, 0.12));
    border-color: var(--success, #22c55e);
    color: var(--success, #16a34a);
  }

  .verify-banner.invalid {
    background: var(--danger-soft, rgba(239, 68, 68, 0.12));
    border-color: var(--danger, #ef4444);
    color: var(--danger, #ef4444);
  }

  .verify-status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 15px;
  }

  .verify-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    opacity: 0.85;
  }

  .badge-error {
    background: var(--danger-soft, rgba(239, 68, 68, 0.12));
    color: var(--danger, #ef4444);
  }
</style>

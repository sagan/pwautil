<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { WORDLISTS, type WordlistId } from "./wordlists";

  const params = createToolParams({
    tab: "password",
    count: 1,
    upper: false,
    noHyphens: false,
    pwLength: 32,
    pwLower: true,
    pwUpper: true,
    pwDigits: true,
    pwSymbols: false,
    pwNoAmbiguous: false,
    memWordlist: "bip39",
    memWords: 12,
    memSep: "space",
    keyLength: 32,
    keyFormat: "base64",
  });

  const SEPARATORS: Record<string, string> = {
    hyphen: "-",
    space: " ",
    none: "",
  };

  let output = $state("");
  let entropyBits = $state(0);
  let charCountLabel = $state("0");

  function randomInt(max: number): number {
    const arr = new Uint32Array(1);
    const limit = Math.floor(0xffffffff / max) * max;
    let val = 0;
    do {
      crypto.getRandomValues(arr);
      val = arr[0];
    } while (val >= limit);
    return val % max;
  }

  function makeUuid(): string {
    let id =
      typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
            const r = randomInt(16);
            return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
          });
    if (params.state.noHyphens) id = id.replace(/-/g, "");
    if (params.state.upper) id = id.toUpperCase();
    return id;
  }

  function bytesToBase64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }

  function bytesToHex(bytes: Uint8Array): string {
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  function generate() {
    const count = Math.max(1, Math.min(100, Number(params.state.count) || 1));
    if (params.state.tab === "uuid") {
      const list = Array.from({ length: count }, makeUuid);
      output = list.join("\n");
      entropyBits = 122;
      historyStore.recordDebounced("uuid-password", {
        summary: `UUID v4 × ${count}`,
        inputPreview: `count=${count}`,
        outputPreview: list[0],
        params: { ...params.state },
      });
    } else if (params.state.tab === "key") {
      const byteLen = Math.max(1, Math.min(1024, Math.floor(Number(params.state.keyLength) || 32)));
      const fmt = params.state.keyFormat === "hex" ? "hex" : "base64";
      const list: string[] = [];
      for (let i = 0; i < count; i++) {
        const bytes = new Uint8Array(byteLen);
        crypto.getRandomValues(bytes);
        list.push(fmt === "hex" ? bytesToHex(bytes) : bytesToBase64(bytes));
      }
      output = list.join("\n");
      entropyBits = byteLen * 8;
      historyStore.recordDebounced("uuid-password", {
        summary: `Key (${byteLen}B ${fmt} × ${count})`,
        inputPreview: `bytes=${byteLen}, format=${fmt}, count=${count}`,
        outputPreview: `${"•".repeat(Math.min(byteLen, 12))} (${entropyBits} bits)`,
        params: { ...params.state },
      });
    } else if (params.state.tab === "memorable") {
      const wordlistId: WordlistId =
        params.state.memWordlist === "bip39" || params.state.memWordlist === "eff-short"
          ? params.state.memWordlist
          : "eff-large";
      const words = WORDLISTS[wordlistId];
      const wordCount = Math.max(3, Math.min(24, Math.floor(Number(params.state.memWords) || 8)));
      const sep = SEPARATORS[params.state.memSep] ?? " ";
      const list: string[] = [];
      for (let i = 0; i < count; i++) {
        const picked: string[] = [];
        for (let j = 0; j < wordCount; j++) {
          picked.push(words[randomInt(words.length)]);
        }
        list.push(picked.join(sep));
      }
      output = list.join("\n");
      entropyBits = Math.round(wordCount * Math.log2(words.length));
      const lengths = list.map((s) => s.length);
      const minLen = Math.min(...lengths);
      const maxLen = Math.max(...lengths);
      charCountLabel = minLen === maxLen ? String(minLen) : `${minLen}–${maxLen}`;
      historyStore.recordDebounced("uuid-password", {
        summary: `Passphrase (${wordCount} words ${wordlistId} × ${count})`,
        inputPreview: `wordlist=${wordlistId}, words=${wordCount}, sep=${params.state.memSep}, count=${count}`,
        outputPreview: `${"•".repeat(Math.min(wordCount, 12))} (~${entropyBits} bits)`,
        params: { ...params.state },
      });
    } else {
      let charset = "";
      if (params.state.pwLower) charset += "abcdefghijklmnopqrstuvwxyz";
      if (params.state.pwUpper) charset += "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      if (params.state.pwDigits) charset += "0123456789";
      if (params.state.pwSymbols) charset += "!@#$%^&*()-_=+[]{};:,.<>?";
      if (params.state.pwNoAmbiguous) charset = charset.replace(/[0O1lI]/g, "");
      if (!charset) {
        output = "";
        entropyBits = 0;
        return;
      }
      const len = Math.max(4, Math.min(128, Number(params.state.pwLength) || 32));
      const list: string[] = [];
      for (let i = 0; i < count; i++) {
        let pw = "";
        for (let j = 0; j < len; j++) {
          pw += charset[randomInt(charset.length)];
        }
        list.push(pw);
      }
      output = list.join("\n");
      entropyBits = Math.round(len * Math.log2(charset.length));
      historyStore.recordDebounced("uuid-password", {
        summary: `Password (${len} chars × ${count})`,
        inputPreview: `len=${len}, count=${count}`,
        outputPreview: `${"•".repeat(Math.min(len, 12))} (~${entropyBits} bits)`,
        params: { ...params.state },
      });
    }
  }

  $effect(() => {
    void params.state.tab;
    void params.state.count;
    void params.state.upper;
    void params.state.noHyphens;
    void params.state.pwLength;
    void params.state.pwLower;
    void params.state.pwUpper;
    void params.state.pwDigits;
    void params.state.pwSymbols;
    void params.state.pwNoAmbiguous;
    void params.state.memWordlist;
    void params.state.memWords;
    void params.state.memSep;
    void params.state.keyLength;
    void params.state.keyFormat;
    params.syncToUrl();
    generate();
  });
</script>

<div class="panel">
  <div class="toolbar">
    <div class="segmented">
      <button
        type="button"
        class:active={params.state.tab === "password"}
        onclick={() => (params.state.tab = "password")}
      >
        {t("gen.tabPassword")}
      </button>
      <button
        type="button"
        class:active={params.state.tab === "memorable"}
        onclick={() => (params.state.tab = "memorable")}
      >
        {t("gen.tabMemorable")}
      </button>
      <button type="button" class:active={params.state.tab === "key"} onclick={() => (params.state.tab = "key")}>
        {t("gen.tabKey")}
      </button>
      <button type="button" class:active={params.state.tab === "uuid"} onclick={() => (params.state.tab = "uuid")}>
        {t("gen.tabUuid")}
      </button>
    </div>

    <label class="inline-num">
      <span>{t("gen.count")}</span>
      <input type="number" class="input" style="width:72px" min="1" max="100" bind:value={params.state.count} />
    </label>

    <div class="toolbar-spacer"></div>

    <button type="button" class="btn btn-primary btn-sm" onclick={generate}>
      {t("gen.generate")}
    </button>
    <CopyButton text={output} />
  </div>

  {#if params.state.tab === "uuid"}
    <div class="options-row">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.upper} />
        <span>{t("gen.uppercase")}</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.noHyphens} />
        <span>{t("gen.noHyphens")}</span>
      </label>
    </div>
  {:else if params.state.tab === "key"}
    <div class="options-row">
      <div class="inline-num">
        <span>{t("gen.keyLength")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={Number(params.state.keyLength) === 16}
            onclick={() => (params.state.keyLength = 16)}
          >
            16
          </button>
          <button
            type="button"
            class:active={Number(params.state.keyLength) === 32}
            onclick={() => (params.state.keyLength = 32)}
          >
            32
          </button>
          <button
            type="button"
            class:active={Number(params.state.keyLength) !== 16 && Number(params.state.keyLength) !== 32}
            onclick={() => {
              if (Number(params.state.keyLength) === 16 || Number(params.state.keyLength) === 32) {
                params.state.keyLength = 64;
              }
            }}
          >
            {t("gen.custom")}
          </button>
        </div>
        <input type="number" class="input" style="width:76px" min="1" max="1024" bind:value={params.state.keyLength} />
        <span>{t("gen.bytes")}</span>
      </div>

      <div class="inline-num">
        <span>{t("gen.keyFormat")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.keyFormat === "base64"}
            onclick={() => (params.state.keyFormat = "base64")}
          >
            Base64
          </button>
          <button
            type="button"
            class:active={params.state.keyFormat === "hex"}
            onclick={() => (params.state.keyFormat = "hex")}
          >
            Hex
          </button>
        </div>
      </div>

      <span
        class="badge"
        class:badge-success={entropyBits >= 128}
        class:badge-warning={entropyBits < 128 && entropyBits >= 64}
        class:badge-danger={entropyBits < 64}
      >
        {t("gen.entropy", { bits: entropyBits })}
      </span>
    </div>
  {:else if params.state.tab === "memorable"}
    <div class="options-row">
      <label class="inline-num">
        <span>{t("gen.wordCount")}: <strong>{params.state.memWords}</strong></span>
        <input type="range" min="3" max="24" bind:value={params.state.memWords} />
      </label>
      <span
        class="badge"
        class:badge-success={entropyBits >= 80}
        class:badge-warning={entropyBits < 80 && entropyBits >= 50}
        class:badge-danger={entropyBits < 50}
      >
        {t("gen.entropy", { bits: entropyBits })}
      </span>
      <span class="badge">
        {t("gen.charCount", { count: charCountLabel })}
      </span>
    </div>
    <div class="options-row">
      <div class="inline-num">
        <span>{t("gen.wordlist")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.memWordlist === "bip39"}
            onclick={() => (params.state.memWordlist = "bip39")}
          >
            {t("gen.wordlistBip39")}
          </button>
          <button
            type="button"
            class:active={params.state.memWordlist === "eff-short"}
            onclick={() => (params.state.memWordlist = "eff-short")}
          >
            {t("gen.wordlistEffShort")}
          </button>
          <button
            type="button"
            class:active={params.state.memWordlist === "eff-large"}
            onclick={() => (params.state.memWordlist = "eff-large")}
          >
            {t("gen.wordlistEffLarge")}
          </button>
        </div>
      </div>

      <div class="inline-num">
        <span>{t("gen.separator")}</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.memSep === "hyphen"}
            onclick={() => (params.state.memSep = "hyphen")}
          >
            {t("gen.sepHyphen")}
          </button>
          <button
            type="button"
            class:active={params.state.memSep === "space"}
            onclick={() => (params.state.memSep = "space")}
          >
            {t("gen.sepSpace")}
          </button>
          <button
            type="button"
            class:active={params.state.memSep === "none"}
            onclick={() => (params.state.memSep = "none")}
          >
            {t("gen.sepNone")}
          </button>
        </div>
      </div>
    </div>
  {:else}
    <div class="options-row">
      <label class="inline-num">
        <span>{t("gen.length")}: <strong>{params.state.pwLength}</strong></span>
        <input type="range" min="6" max="64" bind:value={params.state.pwLength} />
      </label>
      <span
        class="badge"
        class:badge-success={entropyBits >= 80}
        class:badge-warning={entropyBits < 80 && entropyBits >= 50}
        class:badge-danger={entropyBits < 50}
      >
        {t("gen.entropy", { bits: entropyBits })}
      </span>
    </div>
    <div class="options-row">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.pwLower} />
        <span>{t("gen.lower")}</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.pwUpper} />
        <span>{t("gen.upper")}</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.pwDigits} />
        <span>{t("gen.digits")}</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.pwSymbols} />
        <span>{t("gen.symbols")}</span>
      </label>
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.pwNoAmbiguous} />
        <span>{t("gen.excludeAmbiguous")}</span>
      </label>
    </div>
  {/if}

  <textarea class="textarea mono" rows="10" readonly value={output}></textarea>
</div>

<style>
  .inline-num {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .options-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    margin-bottom: 12px;
  }
</style>

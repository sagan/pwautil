<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  interface Props {
    lang: string;
    continuous: boolean;
    onchangelang: (lang: string) => void;
    onchangecontinuous: (val: boolean) => void;
    oncommit: (text: string) => void;
  }

  let { lang, continuous, onchangelang, onchangecontinuous, oncommit }: Props = $props();

  interface SpeechRecognitionResultLike {
    isFinal: boolean;
    0: { transcript: string };
  }

  interface SpeechRecognitionEventLike {
    resultIndex: number;
    results: ArrayLike<SpeechRecognitionResultLike>;
  }

  interface SpeechRecognitionErrorEventLike {
    error: string;
    message?: string;
  }

  interface SpeechRecognitionInstance {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onstart: (() => void) | null;
    onend: (() => void) | null;
    onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
    onresult: ((e: SpeechRecognitionEventLike) => void) | null;
    start: () => void;
    stop: () => void;
    abort: () => void;
  }

  type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

  function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
    if (typeof window === "undefined") return null;
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  }

  const SPEECH_LANGS = [
    { code: "zh-CN", label: "中文 (简体)" },
    { code: "zh-TW", label: "中文 (繁體)" },
    { code: "ja-JP", label: "日本語" },
    { code: "en-US", label: "English (US)" },
    { code: "en-GB", label: "English (UK)" },
    { code: "ko-KR", label: "한국어" },
    { code: "fr-FR", label: "Français" },
    { code: "de-DE", label: "Deutsch" },
    { code: "es-ES", label: "Español" },
  ];

  let supported = $state(Boolean(getSpeechRecognitionCtor()));
  let listening = $state(false);
  let interimText = $state("");
  let errorMsg = $state("");

  let recognition: SpeechRecognitionInstance | null = null;

  function stopListening() {
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Ignore stop error
      }
    }
    listening = false;
    interimText = "";
  }

  function startListening() {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      supported = false;
      return;
    }

    errorMsg = "";
    interimText = "";

    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // Ignore
      }
    }

    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = continuous;
    rec.interimResults = true;

    rec.onstart = () => {
      listening = true;
      errorMsg = "";
    };

    rec.onresult = (event) => {
      let interim = "";
      let finalChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript ?? "";
        if (res.isFinal) {
          finalChunk += transcript;
        } else {
          interim += transcript;
        }
      }
      interimText = interim;
      if (finalChunk) {
        oncommit(finalChunk);
      }
    };

    rec.onerror = (event) => {
      if (event.error === "no-speech") {
        errorMsg = t("textInput.voice.errNoSpeech");
      } else if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        errorMsg = t("textInput.voice.errNotAllowed");
      } else if (event.error === "network") {
        errorMsg = t("textInput.voice.errNetwork");
      } else if (event.error !== "aborted") {
        errorMsg = `${t("common.error")}: ${event.error}`;
      }
      listening = false;
      interimText = "";
    };

    rec.onend = () => {
      listening = false;
      interimText = "";
    };

    recognition = rec;
    try {
      rec.start();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
      listening = false;
    }
  }

  function toggleListening() {
    if (listening) {
      stopListening();
    } else {
      startListening();
    }
  }

  onDestroy(() => {
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // Ignore
      }
      recognition = null;
    }
  });
</script>

<div class="panel voice-panel">
  {#if !supported}
    <div class="alert alert-warning">
      {t("textInput.voice.unsupported")}
    </div>
  {:else}
    <div class="voice-controls">
      <button
        type="button"
        class="btn"
        class:btn-primary={!listening}
        class:btn-recording={listening}
        onclick={toggleListening}
      >
        <Icon name={listening ? "mic-off" : "mic"} size={16} />
        <span>{listening ? t("textInput.voice.stop") : t("textInput.voice.start")}</span>
      </button>

      <select
        class="select lang-select"
        value={lang}
        onchange={(e) => onchangelang((e.currentTarget as HTMLSelectElement).value)}
        disabled={listening}
        aria-label={t("textInput.voice.lang")}
      >
        {#each SPEECH_LANGS as item}
          <option value={item.code}>{item.label}</option>
        {/each}
      </select>

      <label class="continuous-toggle">
        <input
          type="checkbox"
          checked={continuous}
          onchange={(e) => onchangecontinuous((e.currentTarget as HTMLInputElement).checked)}
          disabled={listening}
        />
        <span>{t("textInput.voice.continuous")}</span>
      </label>

      {#if listening}
        <span class="listening-badge">
          <span class="pulse-dot"></span>
          {t("textInput.voice.listening")}
        </span>
      {/if}
    </div>

    {#if interimText}
      <div class="interim-box">
        <span class="interim-label">{t("textInput.voice.interim")}:</span>
        <span class="interim-text">{interimText}</span>
      </div>
    {/if}

    {#if errorMsg}
      <div class="alert alert-error">{errorMsg}</div>
    {/if}

    <p class="voice-hint">{t("textInput.voice.hint")}</p>
  {/if}
</div>

<style>
  .voice-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .voice-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .lang-select {
    width: auto;
    min-width: 150px;
  }

  .continuous-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .btn-recording {
    background: var(--danger);
    border-color: var(--danger);
    color: #ffffff;
  }

  .btn-recording:hover:not(:disabled) {
    opacity: 0.92;
    background: var(--danger);
  }

  .listening-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--danger);
  }

  .pulse-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--danger);
    animation: voicePulse 1.1s ease-in-out infinite;
  }

  @keyframes voicePulse {
    0%,
    100% {
      transform: scale(0.9);
      opacity: 0.5;
    }
    50% {
      transform: scale(1.25);
      opacity: 1;
    }
  }

  .interim-box {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px dashed var(--border-strong);
    font-size: 14px;
  }

  .interim-label {
    font-size: 12px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .interim-text {
    color: var(--text);
  }

  .voice-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }
</style>

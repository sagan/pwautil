export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

export function normalizeSpeechLang(code: string): string {
  if (!code) return "";
  const normalized = code.trim().replace(/_/g, "-");
  const lower = normalized.toLowerCase();
  if (lower === "zh" || lower === "zh-hans") return "zh-CN";
  if (lower === "zh-hant") return "zh-TW";
  return normalized;
}

function voiceScore(voice: SpeechSynthesisVoice): number {
  return (voice.default ? 2 : 0) + (voice.localService ? 1 : 0);
}

function pickHighestScore(candidates: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestScore = voiceScore(best);
  for (let i = 1; i < candidates.length; i++) {
    const score = voiceScore(candidates[i]);
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best;
}

export function pickVoiceForLang(
  voices: SpeechSynthesisVoice[],
  lang: string
): SpeechSynthesisVoice | null {
  if (!lang || voices.length === 0) return null;

  const target = normalizeSpeechLang(lang).toLowerCase();
  const normalizedVoices = voices.map((voice) => ({
    voice,
    lang: voice.lang.trim().replace(/_/g, "-").toLowerCase(),
  }));

  // 1. Exact BCP-47 tag match
  const exact = normalizedVoices.filter((v) => v.lang === target).map((v) => v.voice);
  if (exact.length > 0) return pickHighestScore(exact);

  // 2. Chinese script-aware match
  if (target === "zh-tw" || target === "zh-hk" || target === "zh-hant") {
    const trad = normalizedVoices
      .filter((v) => v.lang === "zh-tw" || v.lang === "zh-hk" || v.lang.startsWith("zh-hant"))
      .map((v) => v.voice);
    if (trad.length > 0) return pickHighestScore(trad);
  } else if (target === "zh-cn" || target === "zh-hans" || target === "zh") {
    const simp = normalizedVoices
      .filter((v) => v.lang === "zh-cn" || v.lang === "zh-sg" || v.lang.startsWith("zh-hans"))
      .map((v) => v.voice);
    if (simp.length > 0) return pickHighestScore(simp);
  }

  // 3. Primary language subtag match (e.g. "en" -> "en-us")
  const primary = target.split("-")[0];
  if (!primary) return null;
  const samePrimary = normalizedVoices
    .filter((v) => v.lang === primary || v.lang.startsWith(`${primary}-`))
    .map((v) => v.voice);
  return pickHighestScore(samePrimary);
}

export function isSpeechCancelError(errorCode: string): boolean {
  return errorCode === "canceled" || errorCode === "interrupted";
}

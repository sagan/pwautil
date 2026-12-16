/**
 * French text normalization, diacritic-insensitive search helpers,
 * accent quick-insert characters, and Web Speech API TTS utility.
 */

export const FRENCH_ACCENT_CHARS = [
  "é",
  "è",
  "ê",
  "ë",
  "à",
  "â",
  "ç",
  "ù",
  "û",
  "ü",
  "î",
  "ï",
  "ô",
  "œ",
  "æ",
] as const;

/**
 * Normalize French text for diacritic-insensitive matching:
 * - Lowercases
 * - Expands ligatures œ -> oe, æ -> ae
 * - Strips combining diacritical marks (é -> e, à -> a, ç -> c, etc.)
 * - Normalizes curly apostrophes to straight '
 */
export function normalizeFrench(input: string): string {
  return input
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * Check if a French word starts with a vowel (for elision l', j', d', etc.).
 */
export function startsWithFrenchVowel(word: string): boolean {
  if (!word) return false;
  const ch = word.trim().toLowerCase()[0];
  return "aàâäeéèêëiîïoôöuùûüyœæ".includes(ch);
}

/**
 * Check if a French word takes elision (starts with vowel or mute h).
 */
export function takesElision(word: string, isAspirateH = false): boolean {
  if (!word) return false;
  const lower = word.trim().toLowerCase();
  if (startsWithFrenchVowel(lower)) return true;
  if (lower.startsWith("h")) return !isAspirateH;
  return false;
}

/**
 * Score how well `candidate` matches `query` (both raw and normalized).
 * Lower score = better match. Returns -1 if no match.
 */
export function scoreFrenchMatch(
  candidate: string,
  candidateNorm: string,
  queryRaw: string,
  queryNorm: string,
): number {
  if (!queryNorm) return -1;
  const candLower = candidate.toLowerCase();
  if (candLower === queryRaw) return 0;
  if (candidateNorm === queryNorm) return 1;
  if (candLower.startsWith(queryRaw)) return 2;
  if (candidateNorm.startsWith(queryNorm)) return 3;
  // Also match after hyphen or space
  if (candidateNorm.includes("-" + queryNorm) || candidateNorm.includes(" " + queryNorm)) return 4;
  if (queryNorm.length >= 2 && candidateNorm.includes(queryNorm)) return 5;
  return -1;
}

/**
 * Speak French text using browser Web Speech API.
 */
export function isSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function speakFrench(text: string, rate = 1.0): void {
  if (!isSpeechSupported() || !text.trim()) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "fr-FR";
    utter.rate = rate;
    const voices = synth.getVoices();
    const frVoice =
      voices.find((v) => v.lang.toLowerCase() === "fr-fr") ||
      voices.find((v) => v.lang.toLowerCase().startsWith("fr"));
    if (frVoice) utter.voice = frVoice;
    synth.speak(utter);
  } catch {
    // Ignore speech synthesis errors on restricted platforms
  }
}

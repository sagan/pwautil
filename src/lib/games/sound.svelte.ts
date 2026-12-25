const STORAGE_KEY = "pwautil:games:sound";

function loadInitialSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "0") return false;
    if (saved === "1") return true;
    // Migrate legacy huarongdao preference if present
    const legacy = localStorage.getItem("pwautil:huarongdao:sound");
    if (legacy === "0") return false;
  } catch {
    // ignore storage errors
  }
  return true;
}

class GameSoundStore {
  enabled = $state<boolean>(loadInitialSoundEnabled());

  toggle() {
    this.setEnabled(!this.enabled);
    if (this.enabled) {
      playSelectSound(true);
    }
  }

  setEnabled(next: boolean) {
    this.enabled = next;
    try {
      localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }
}

export const gameSound = new GameSoundStore();

let sharedCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;

function getAudioContext(force = false): AudioContext | null {
  if (!force && !gameSound.enabled) return null;
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedCtx) {
    try {
      sharedCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === "suspended") {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 0.14);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  return buffer;
}

function playNoiseBurst(
  ctx: AudioContext,
  start: number,
  duration: number,
  filterType: BiquadFilterType,
  freq: number,
  q: number,
  peakGain: number,
) {
  try {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, start);
    filter.Q.setValueAtTime(q, start);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + Math.min(0.006, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(start);
    src.stop(start + duration + 0.01);
  } catch {
    // ignore audio scheduling issues
  }
}

function playTone(
  ctx: AudioContext,
  type: OscillatorType,
  start: number,
  duration: number,
  freqStart: number,
  freqEnd: number,
  peakGain: number,
) {
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, start);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), start + duration);
    }

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + Math.min(0.008, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.015);
  } catch {
    // ignore
  }
}

/** Subtle tap when selecting a piece, card, or cell */
export function playSelectSound(force = false): void {
  const ctx = getAudioContext(force);
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.96 + Math.random() * 0.08;
  playTone(ctx, "sine", now, 0.032, 560 * jitter, 380 * jitter, 0.065);
}

/** Crisp Go/Gomoku/Reversi stone clack on wooden board */
export function playStoneSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.95 + Math.random() * 0.1;
  playNoiseBurst(ctx, now, 0.022, "bandpass", 2400 * jitter, 2.2, 0.16);
  playTone(ctx, "triangle", now, 0.055, 420 * jitter, 155 * jitter, 0.22);
  playTone(ctx, "sine", now, 0.028, 1380 * jitter, 720 * jitter, 0.08);
}

/** Soft disc flip sound for Reversi */
export function playFlipSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.96 + Math.random() * 0.08;
  playNoiseBurst(ctx, now, 0.026, "bandpass", 1900 * jitter, 1.6, 0.11);
  playTone(ctx, "triangle", now + 0.008, 0.048, 340 * jitter, 210 * jitter, 0.14);
}

/** Warm wooden piece move sound (Chess, Xiangqi, Shogi, Doushouqi, Backgammon) */
export function playPieceSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.95 + Math.random() * 0.1;
  playNoiseBurst(ctx, now, 0.028, "bandpass", 1450 * jitter, 1.8, 0.14);
  playTone(ctx, "triangle", now, 0.065, 310 * jitter, 118 * jitter, 0.21);
}

/** Heavier tactile capture / hit sound */
export function playCaptureSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.95 + Math.random() * 0.1;
  playNoiseBurst(ctx, now, 0.045, "bandpass", 1100 * jitter, 1.4, 0.24);
  playTone(ctx, "triangle", now, 0.09, 250 * jitter, 78 * jitter, 0.28);
  playTone(ctx, "sine", now + 0.012, 0.05, 580 * jitter, 240 * jitter, 0.11);
}

/** Alert chime when a King/General is put in check */
export function playCheckSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, "triangle", now, 0.12, 660, 660, 0.14);
  playTone(ctx, "triangle", now + 0.09, 0.18, 880, 860, 0.15);
}

/** Ascending chime for promotion or shogi piece drop */
export function playPromoteSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, "triangle", now, 0.08, 440, 520, 0.14);
  playTone(ctx, "triangle", now + 0.06, 0.14, 659.25, 783.99, 0.15);
}

/** Crisp papery card flick/place sound */
export function playCardSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.94 + Math.random() * 0.12;
  playNoiseBurst(ctx, now, 0.042, "highpass", 1800 * jitter, 1.1, 0.15);
  playTone(ctx, "sine", now, 0.025, 290 * jitter, 140 * jitter, 0.08);
}

/** Quick soft card draw / deal swish */
export function playCardDealSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.94 + Math.random() * 0.12;
  playNoiseBurst(ctx, now, 0.055, "bandpass", 2800 * jitter, 0.9, 0.13);
}

/** Staggered multi-card dealing riffle for new games or Spider deals */
export function playDealBurstSound(count = 4): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const n = Math.min(Math.max(1, count), 6);
  for (let i = 0; i < n; i++) {
    const t0 = now + i * 0.055;
    const jitter = 0.92 + Math.random() * 0.16;
    playNoiseBurst(ctx, t0, 0.042, "bandpass", 2600 * jitter, 1.0, 0.095);
  }
}

/** Multi-click wooden dice rattle for Backgammon */
export function playDiceSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const offsets = [0, 0.042, 0.09, 0.145, 0.21];
  offsets.forEach((off, i) => {
    const jitter = 0.88 + Math.random() * 0.24;
    const gainScale = 1 - i * 0.12;
    playNoiseBurst(ctx, now + off, 0.02, "bandpass", 1800 * jitter, 2.4, 0.13 * gainScale);
    playTone(ctx, "triangle", now + off, 0.028, 460 * jitter, 230 * jitter, 0.12 * gainScale);
  });
}

/** Light crisp click for Minesweeper reveal / Sudoku digit entry */
export function playTileSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const jitter = 0.96 + Math.random() * 0.08;
  playNoiseBurst(ctx, now, 0.016, "highpass", 2200 * jitter, 1.4, 0.09);
  playTone(ctx, "sine", now, 0.036, 520 * jitter, 310 * jitter, 0.11);
}

/** Distinct double-tick for Minesweeper flag / Sudoku pencil note */
export function playFlagSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, "triangle", now, 0.045, 620, 740, 0.11);
}

/** Pleasant bright ding for foundation/sequence clear, bear-off, or chord reveal */
export function playClearSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, "triangle", now, 0.09, 587.33, 659.25, 0.13);
  playTone(ctx, "triangle", now + 0.06, 0.15, 880, 920, 0.14);
}

/** Soft low thud for invalid move / conflict */
export function playErrorSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, "sawtooth", now, 0.09, 175, 115, 0.08);
}

/** Soft descending tap for undo actions */
export function playUndoSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, "sine", now, 0.06, 260, 165, 0.11);
}

/** Warm celebratory arpeggio on victory */
export function playWinSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, idx) => {
    playTone(ctx, "triangle", now + idx * 0.085, 0.3, freq, freq, 0.14);
  });
}

/** Descending minor tone on defeat or mine explosion */
export function playLoseSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playNoiseBurst(ctx, now, 0.12, "lowpass", 420, 0.8, 0.18);
  playTone(ctx, "triangle", now, 0.18, 330, 260, 0.13);
  playTone(ctx, "triangle", now + 0.14, 0.28, 247, 175, 0.14);
}

/** Neutral chord for draw */
export function playDrawSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, "triangle", now, 0.16, 440, 440, 0.11);
  playTone(ctx, "triangle", now + 0.12, 0.22, 392, 392, 0.11);
}

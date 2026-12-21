import type { TranscriptSegment } from "./models";

export const WHISPER_SAMPLE_RATE = 16_000;

/**
 * Downmix multi-channel planar PCM to mono by averaging channels.
 */
export function downmixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];

  const length = channels[0].length;
  const mono = new Float32Array(length);
  const invCount = 1 / channels.length;

  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let c = 0; c < channels.length; c++) {
      sum += channels[c][i];
    }
    mono[i] = sum * invCount;
  }
  return mono;
}

/**
 * Linearly resample a mono Float32Array to 16,000 Hz for Whisper.
 */
export function resampleTo16kHz(
  input: Float32Array,
  sourceSampleRate: number,
): Float32Array {
  if (sourceSampleRate === WHISPER_SAMPLE_RATE || input.length === 0) {
    return input;
  }

  const ratio = sourceSampleRate / WHISPER_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcPos = i * ratio;
    const lo = Math.floor(srcPos);
    const hi = Math.min(lo + 1, input.length - 1);
    const frac = srcPos - lo;
    output[i] = input[lo] * (1 - frac) + input[hi] * frac;
  }
  return output;
}

/**
 * Decode an audio/video File or Blob into 16 kHz mono Float32Array PCM using Web Audio API.
 */
export async function decodeAudioBlobTo16kMono(
  blob: Blob,
): Promise<{ samples: Float32Array; durationSec: number }> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    throw new Error("Web Audio API is not supported in this browser.");
  }

  // Request 16 kHz AudioContext directly where supported, and always resample if the browser ignores it
  const ctx = new AudioCtx({ sampleRate: WHISPER_SAMPLE_RATE });
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
      channels.push(audioBuffer.getChannelData(ch));
    }
    const mono = downmixToMono(channels);
    const samples =
      audioBuffer.sampleRate === WHISPER_SAMPLE_RATE
        ? new Float32Array(mono)
        : resampleTo16kHz(mono, audioBuffer.sampleRate);

    return {
      samples,
      durationSec: audioBuffer.duration,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Detect whether a usable WebGPU adapter is available.
 */
export async function hasWebGPUAdapter(): Promise<boolean> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(opts?: unknown): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    return adapter != null;
  } catch {
    return false;
  }
}

export function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const totalSec = Math.floor(seconds);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatSubtitleTime(seconds: number, decimalSep: "," | "."): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(clamped * 1000);
  const hrs = Math.floor(totalMs / 3_600_000);
  const mins = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return (
    `${String(hrs).padStart(2, "0")}:` +
    `${String(mins).padStart(2, "0")}:` +
    `${String(secs).padStart(2, "0")}${decimalSep}` +
    `${String(ms).padStart(3, "0")}`
  );
}

export function segmentsToSrt(segments: TranscriptSegment[]): string {
  return segments
    .map((seg, i) => {
      const start = formatSubtitleTime(seg.start, ",");
      const end = formatSubtitleTime(Math.max(seg.end, seg.start + 0.2), ",");
      return `${i + 1}\n${start} --> ${end}\n${seg.text.trim()}`;
    })
    .join("\n\n");
}

export function segmentsToVtt(segments: TranscriptSegment[]): string {
  const body = segments
    .map((seg) => {
      const start = formatSubtitleTime(seg.start, ".");
      const end = formatSubtitleTime(Math.max(seg.end, seg.start + 0.2), ".");
      return `${start} --> ${end}\n${seg.text.trim()}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}`;
}

export interface LiveMicCallbacks {
  onLevel: (level: number, isSpeech: boolean) => void;
  onSpeechSegment: (samples: Float32Array, startSec: number, endSec: number) => void;
  onError?: (err: Error) => void;
}

export interface LiveMicOptions {
  deviceId?: string;
  /** RMS threshold above which audio is considered speech (0.005 - 0.08). Default 0.015 */
  speechThreshold?: number;
  /** Silence duration in ms before finalizing a speech segment. Default 900 */
  silenceMs?: number;
  /** Maximum segment length in seconds before forced flush. Default 12 */
  maxSegmentSec?: number;
  /** Minimum speech duration in seconds to emit. Default 0.45 */
  minSegmentSec?: number;
}

/**
 * Real-time microphone capturer with lightweight energy-based VAD.
 * Captures audio via Web Audio API, resamples to 16 kHz mono, and emits
 * speech segments automatically on pauses or max segment duration.
 */
export class LiveMicCapturer {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;

  private speechThreshold: number;
  private silenceMs: number;
  private maxSegmentSec: number;
  private minSegmentSec: number;
  private callbacks: LiveMicCallbacks;

  private active = false;
  private startPerfMs = 0;

  // Pre-roll buffer (~300ms at 16kHz = 4800 samples) to avoid clipping word starts
  private preRollChunks: Float32Array[] = [];
  private preRollSamples = 0;
  private readonly maxPreRollSamples = Math.round(WHISPER_SAMPLE_RATE * 0.35);

  // Active speech accumulation
  private inSpeech = false;
  private speechChunks: Float32Array[] = [];
  private speechSamples = 0;
  private speechStartSec = 0;
  private lastSpeechPerfMs = 0;

  constructor(callbacks: LiveMicCallbacks, options: LiveMicOptions = {}) {
    this.callbacks = callbacks;
    this.speechThreshold = options.speechThreshold ?? 0.015;
    this.silenceMs = options.silenceMs ?? 900;
    this.maxSegmentSec = options.maxSegmentSec ?? 12;
    this.minSegmentSec = options.minSegmentSec ?? 0.45;
  }

  setThreshold(value: number) {
    this.speechThreshold = Math.max(0.003, Math.min(0.15, value));
  }

  async start(deviceId?: string): Promise<void> {
    if (this.active) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }

    const constraints: MediaStreamConstraints = {
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    };

    this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    this.ctx = new AudioCtx({ sampleRate: WHISPER_SAMPLE_RATE });
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    this.source = this.ctx.createMediaStreamSource(this.stream);
    // 4096 frames at 16kHz ≈ 256ms per callback (or ~85ms at 48kHz)
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    this.silentGain = this.ctx.createGain();
    this.silentGain.gain.value = 0;

    this.active = true;
    this.startPerfMs = performance.now();
    this.preRollChunks = [];
    this.preRollSamples = 0;
    this.inSpeech = false;
    this.speechChunks = [];
    this.speechSamples = 0;

    const nativeRate = this.ctx.sampleRate;

    this.processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!this.active) return;
      const input = event.inputBuffer.getChannelData(0);
      const resampled =
        nativeRate === WHISPER_SAMPLE_RATE
          ? new Float32Array(input)
          : resampleTo16kHz(input, nativeRate);

      // Calculate RMS energy
      let sumSq = 0;
      for (let i = 0; i < resampled.length; i++) {
        sumSq += resampled[i] * resampled[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, resampled.length));
      // Normalize visual level to 0..1
      const visualLevel = Math.min(1, rms * 8);
      const nowMs = performance.now();
      const elapsedSec = (nowMs - this.startPerfMs) / 1000;
      const isLoud = rms >= this.speechThreshold;

      this.callbacks.onLevel(visualLevel, this.inSpeech || isLoud);

      if (isLoud) {
        this.lastSpeechPerfMs = nowMs;
        if (!this.inSpeech) {
          this.inSpeech = true;
          const preRollSec = this.preRollSamples / WHISPER_SAMPLE_RATE;
          this.speechStartSec = Math.max(0, elapsedSec - preRollSec);
          this.speechChunks = [...this.preRollChunks];
          this.speechSamples = this.preRollSamples;
          this.preRollChunks = [];
          this.preRollSamples = 0;
        }
        this.speechChunks.push(resampled);
        this.speechSamples += resampled.length;

        const segDuration = this.speechSamples / WHISPER_SAMPLE_RATE;
        if (segDuration >= this.maxSegmentSec) {
          this.flushSegment(elapsedSec);
        }
      } else if (this.inSpeech) {
        this.speechChunks.push(resampled);
        this.speechSamples += resampled.length;

        const silenceElapsed = nowMs - this.lastSpeechPerfMs;
        const segDuration = this.speechSamples / WHISPER_SAMPLE_RATE;
        if (silenceElapsed >= this.silenceMs || segDuration >= this.maxSegmentSec) {
          this.flushSegment(elapsedSec);
        }
      } else {
        // Keep short pre-roll ring buffer
        this.preRollChunks.push(resampled);
        this.preRollSamples += resampled.length;
        while (this.preRollSamples > this.maxPreRollSamples && this.preRollChunks.length > 1) {
          const removed = this.preRollChunks.shift()!;
          this.preRollSamples -= removed.length;
        }
      }
    };

    this.source.connect(this.processor);
    this.processor.connect(this.silentGain);
    this.silentGain.connect(this.ctx.destination);
  }

  private flushSegment(endSec: number) {
    if (!this.inSpeech || this.speechSamples === 0) {
      this.inSpeech = false;
      this.speechChunks = [];
      this.speechSamples = 0;
      return;
    }

    const durationSec = this.speechSamples / WHISPER_SAMPLE_RATE;
    const chunks = this.speechChunks;
    const totalSamples = this.speechSamples;
    const startSec = this.speechStartSec;

    this.inSpeech = false;
    this.speechChunks = [];
    this.speechSamples = 0;

    if (durationSec < this.minSegmentSec) {
      return;
    }

    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }

    this.callbacks.onSpeechSegment(merged, startSec, endSec);
  }

  stop(): void {
    if (!this.active) return;
    const elapsedSec = (performance.now() - this.startPerfMs) / 1000;
    this.active = false;
    this.flushSegment(elapsedSec);

    try {
      this.processor?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.source?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.silentGain?.disconnect();
    } catch {
      // ignore
    }
    if (this.processor) {
      this.processor.onaudioprocess = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    if (this.ctx) {
      this.ctx.close().catch(() => undefined);
    }

    this.processor = null;
    this.source = null;
    this.silentGain = null;
    this.stream = null;
    this.ctx = null;
    this.callbacks.onLevel(0, false);
  }
}

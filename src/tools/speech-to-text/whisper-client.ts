import type {
  ComputeDevice,
  ModelLoadProgress,
  QuantizationMode,
  ResolvedDevice,
  TranscriptionResult,
  WhisperModelId,
  WhisperTask,
} from "./models";
import type { WorkerRequest, WorkerResponse } from "./whisper.worker";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: (progress: ModelLoadProgress) => void;
}

export interface LoadedModelInfo {
  modelId: WhisperModelId;
  device: ResolvedDevice;
  quantization: QuantizationMode;
}

export class WhisperWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private loadedInfo: LoadedModelInfo | null = null;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), {
      type: "module",
    });

    worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;

      if (msg.type === "progress") {
        entry.onProgress?.({
          status: msg.status,
          percent: msg.percent,
          loadedBytes: msg.loadedBytes,
          totalBytes: msg.totalBytes,
          currentFile: msg.currentFile,
        });
        return;
      }

      this.pending.delete(msg.id);

      if (msg.type === "error") {
        entry.reject(new Error(msg.message));
      } else if (msg.type === "loaded") {
        this.loadedInfo = {
          modelId: msg.modelId,
          device: msg.device,
          quantization: msg.quantization,
        };
        entry.resolve(this.loadedInfo);
      } else if (msg.type === "result") {
        const result: TranscriptionResult = {
          text: msg.text,
          segments: msg.segments,
          durationMs: msg.durationMs,
          audioDurationSec: msg.audioDurationSec,
          modelId: msg.modelId,
          device: msg.device,
        };
        entry.resolve(result);
      } else if (msg.type === "disposed") {
        this.loadedInfo = null;
        entry.resolve(undefined);
      }
    });

    worker.addEventListener("error", (event) => {
      const err = new Error(event.message || "Whisper Web Worker crashed.");
      this.rejectAll(err);
      this.terminateInternal();
    });

    this.worker = worker;
    return worker;
  }

  private rejectAll(err: Error) {
    for (const [, entry] of this.pending) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  private terminateInternal() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.loadedInfo = null;
  }

  getLoadedModel(): LoadedModelInfo | null {
    return this.loadedInfo;
  }

  async loadModel(
    modelId: WhisperModelId,
    device: ComputeDevice,
    quantization: QuantizationMode,
    onProgress?: (progress: ModelLoadProgress) => void,
  ): Promise<LoadedModelInfo> {
    const worker = this.ensureWorker();
    const id = this.nextId++;

    return new Promise<LoadedModelInfo>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        onProgress,
      });

      const req: WorkerRequest = {
        type: "load",
        id,
        modelId,
        device,
        quantization,
      };
      worker.postMessage(req);
    });
  }

  async transcribe(
    samples: Float32Array,
    options: {
      audioDurationSec: number;
      language: string;
      task: WhisperTask;
      returnTimestamps?: boolean;
    },
  ): Promise<TranscriptionResult> {
    const worker = this.ensureWorker();
    const id = this.nextId++;

    // Clone buffer if it's a sub-view so transferring does not detach caller's buffer unexpectedly
    const transferable =
      samples.byteOffset === 0 && samples.byteLength === samples.buffer.byteLength
        ? samples
        : samples.slice();

    return new Promise<TranscriptionResult>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });

      const req: WorkerRequest = {
        type: "transcribe",
        id,
        samples: transferable,
        audioDurationSec: options.audioDurationSec,
        language: options.language,
        task: options.task,
        returnTimestamps: options.returnTimestamps ?? true,
      };
      worker.postMessage(req, [transferable.buffer]);
    });
  }

  /**
   * Abort any in-flight download or transcription by terminating the worker.
   * Mirrors `browser-whisper`'s cancellation strategy since `pipeline()` accepts no AbortSignal.
   */
  cancel(): void {
    const abortErr = new DOMException("Operation cancelled", "AbortError");
    this.rejectAll(abortErr);
    this.terminateInternal();
  }

  async dispose(): Promise<void> {
    if (!this.worker) {
      this.loadedInfo = null;
      return;
    }
    const id = this.nextId++;
    try {
      await new Promise<void>((resolve, reject) => {
        this.pending.set(id, {
          resolve: () => resolve(),
          reject,
        });
        this.worker?.postMessage({ type: "dispose", id } satisfies WorkerRequest);
      });
    } catch {
      // Ignore
    } finally {
      this.terminateInternal();
    }
  }
}

export const whisperClient = new WhisperWorkerClient();

/**
 * Download and cache a Whisper model into OPFS using a dedicated worker,
 * then dispose the worker to release RAM/VRAM while preserving the OPFS cache.
 * Supports AbortSignal for cancellation from Data Management (/data).
 */
export async function prefetchWhisperModel(
  modelId: WhisperModelId,
  onProgress?: (progress: ModelLoadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException("Download aborted", "AbortError");
  }

  const tempClient = new WhisperWorkerClient();
  const onAbort = () => {
    tempClient.cancel();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    await tempClient.loadModel(modelId, "auto", "hybrid", onProgress);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await tempClient.dispose().catch(() => undefined);
  }
}


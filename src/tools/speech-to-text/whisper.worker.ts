/// <reference lib="webworker" />

import { env, pipeline } from "@huggingface/transformers";
import {
  getWhisperModel,
  type ComputeDevice,
  type QuantizationMode,
  type ResolvedDevice,
  type TranscriptSegment,
  type WhisperModelId,
  type WhisperTask,
} from "./models";
import { createWhisperOPFSCache } from "./opfs-cache";

type ASRPipeline = ((
  input: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{
  text?: string;
  chunks?: Array<{ text: string; timestamp: [number | null, number | null] }>;
}>) & {
  dispose?(): Promise<void>;
};

export type WorkerRequest =
  | {
      type: "load";
      id: number;
      modelId: WhisperModelId;
      device: ComputeDevice;
      quantization: QuantizationMode;
    }
  | {
      type: "transcribe";
      id: number;
      samples: Float32Array;
      audioDurationSec: number;
      language: string;
      task: WhisperTask;
      returnTimestamps: boolean;
    }
  | {
      type: "dispose";
      id: number;
    };

export type WorkerResponse =
  | {
      type: "progress";
      id: number;
      status: "loading" | "warming" | "ready";
      percent: number;
      loadedBytes: number;
      totalBytes: number;
      currentFile: string;
    }
  | {
      type: "loaded";
      id: number;
      modelId: WhisperModelId;
      device: ResolvedDevice;
      quantization: QuantizationMode;
    }
  | {
      type: "result";
      id: number;
      text: string;
      segments: TranscriptSegment[];
      durationMs: number;
      audioDurationSec: number;
      modelId: WhisperModelId;
      device: ResolvedDevice;
    }
  | {
      type: "disposed";
      id: number;
    }
  | {
      type: "error";
      id: number;
      message: string;
    };

let envConfigured = false;
let activePipeline: ASRPipeline | null = null;
let loadedKey = "";
let loadedModelId: WhisperModelId | null = null;
let loadedDevice: ResolvedDevice = "wasm";

function configureEnv(): void {
  if (envConfigured) return;
  envConfigured = true;
  env.allowLocalModels = false;
  // Store model files in OPFS (with transparent fallback/migration from Cache API)
  env.useBrowserCache = false;
  env.useCustomCache = true;
  env.customCache = createWhisperOPFSCache();
}

async function detectWorkerWebGPU(): Promise<boolean> {
  const gpu = (
    self.navigator as unknown as { gpu?: { requestAdapter(opts?: unknown): Promise<unknown> } }
  )?.gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    return adapter != null;
  } catch {
    return false;
  }
}

async function disposeActive(): Promise<void> {
  const current = activePipeline;
  activePipeline = null;
  loadedKey = "";
  loadedModelId = null;
  if (current) {
    try {
      await current.dispose?.();
    } catch {
      // Ignore disposal errors
    }
  }
}

async function createPipelineForDevice(
  reqId: number,
  modelId: WhisperModelId,
  device: ResolvedDevice,
  quantization: QuantizationMode,
): Promise<ASRPipeline> {
  const spec = getWhisperModel(modelId);
  const dtype = quantization === "hybrid" ? spec.hybridDtype : quantization;

  const files = new Map<string, { loaded: number; total: number }>();

  const emitProgress = (currentFile: string) => {
    let loadedBytes = 0;
    let totalBytes = 0;
    for (const s of files.values()) {
      loadedBytes += s.loaded;
      totalBytes += s.total;
    }
    const percent =
      totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;

    const msg: WorkerResponse = {
      type: "progress",
      id: reqId,
      status: "loading",
      percent,
      loadedBytes,
      totalBytes,
      currentFile,
    };
    self.postMessage(msg);
  };

  const asr = (await (pipeline as (...args: unknown[]) => Promise<unknown>)(
    "automatic-speech-recognition",
    spec.hfId,
    {
      device,
      dtype,
      progress_callback: (info: {
        status?: string;
        file?: string;
        loaded?: number;
        total?: number;
      }) => {
        if (!info?.file) return;
        const prev = files.get(info.file);
        if (info.status === "initiate") {
          if (!prev) {
            files.set(info.file, { loaded: 0, total: info.total ?? 0 });
          }
          if (info.total) emitProgress(info.file);
        } else if (info.status === "progress") {
          files.set(info.file, {
            loaded: info.loaded ?? 0,
            total: info.total ?? prev?.total ?? 0,
          });
          emitProgress(info.file);
        } else if (info.status === "done") {
          const total = info.total ?? prev?.total ?? prev?.loaded ?? 0;
          files.set(info.file, { loaded: total, total });
          emitProgress(info.file);
        }
      },
    },
  )) as ASRPipeline;

  return asr;
}

self.addEventListener("message", async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;

  try {
    if (req.type === "dispose") {
      await disposeActive();
      const res: WorkerResponse = { type: "disposed", id: req.id };
      self.postMessage(res);
      return;
    }

    if (req.type === "load") {
      configureEnv();
      const targetDevice: ResolvedDevice =
        req.device === "auto"
          ? (await detectWorkerWebGPU())
            ? "webgpu"
            : "wasm"
          : req.device;

      const nextKey = `${req.modelId}|${targetDevice}|${req.quantization}`;
      if (activePipeline && loadedKey === nextKey) {
        self.postMessage({
          type: "progress",
          id: req.id,
          status: "ready",
          percent: 100,
          loadedBytes: 0,
          totalBytes: 0,
          currentFile: "",
        } satisfies WorkerResponse);
        self.postMessage({
          type: "loaded",
          id: req.id,
          modelId: req.modelId,
          device: loadedDevice,
          quantization: req.quantization,
        } satisfies WorkerResponse);
        return;
      }

      await disposeActive();

      let actualDevice: ResolvedDevice = targetDevice;
      try {
        activePipeline = await createPipelineForDevice(
          req.id,
          req.modelId,
          actualDevice,
          req.quantization,
        );
      } catch (err) {
        // Automatic fallback to WASM if WebGPU fails in auto mode
        if (req.device === "auto" && actualDevice === "webgpu") {
          actualDevice = "wasm";
          activePipeline = await createPipelineForDevice(
            req.id,
            req.modelId,
            actualDevice,
            req.quantization,
          );
        } else {
          throw err;
        }
      }

      loadedKey = `${req.modelId}|${actualDevice}|${req.quantization}`;
      loadedModelId = req.modelId;
      loadedDevice = actualDevice;

      self.postMessage({
        type: "progress",
        id: req.id,
        status: "ready",
        percent: 100,
        loadedBytes: 0,
        totalBytes: 0,
        currentFile: "",
      } satisfies WorkerResponse);

      self.postMessage({
        type: "loaded",
        id: req.id,
        modelId: req.modelId,
        device: actualDevice,
        quantization: req.quantization,
      } satisfies WorkerResponse);
      return;
    }

    if (req.type === "transcribe") {
      if (!activePipeline || !loadedModelId) {
        throw new Error("Whisper model is not loaded yet.");
      }

      const spec = getWhisperModel(loadedModelId);
      const t0 = performance.now();

      const options: Record<string, unknown> = {
        sampling_rate: 16_000,
        chunk_length_s: 30,
        stride_length_s: 5,
      };

      if (req.returnTimestamps) {
        options.return_timestamps = true;
      }

      if (spec.multilingual) {
        if (req.language) {
          options.language = req.language;
        }
        options.task = req.task;
      }

      const raw = await activePipeline(req.samples, options);
      const durationMs = Math.round(performance.now() - t0);

      const segments: TranscriptSegment[] = [];
      if (Array.isArray(raw.chunks) && raw.chunks.length > 0) {
        let segId = 0;
        for (const chunk of raw.chunks) {
          const text = (chunk.text ?? "").trim();
          if (!text) continue;
          const start = chunk.timestamp?.[0] ?? 0;
          const end = chunk.timestamp?.[1] ?? req.audioDurationSec;
          segments.push({
            id: segId++,
            start: Math.max(0, start),
            end: Math.max(start, end),
            text,
          });
        }
      }

      const fullText = (raw.text ?? "").trim() || segments.map((s) => s.text).join(" ").trim();

      const res: WorkerResponse = {
        type: "result",
        id: req.id,
        text: fullText,
        segments,
        durationMs,
        audioDurationSec: req.audioDurationSec,
        modelId: loadedModelId,
        device: loadedDevice,
      };
      self.postMessage(res);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const res: WorkerResponse = {
      type: "error",
      id: req.id,
      message,
    };
    self.postMessage(res);
  }
});

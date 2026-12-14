import type {
  CompressOptions,
  CompressResult,
  ExtractedFilePayload,
  OpenArchiveResult,
  WorkspaceEntry,
} from "./archive-types";

export interface CompressProgress {
  phase: "staging" | "compressing";
  current: number;
  total: number;
  fileName: string;
}

interface PendingCall {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  onChunk?: (chunk: ExtractedFilePayload) => void | Promise<void>;
  onProgress?: (progress: CompressProgress) => void;
  chunkQueue?: Promise<void>;
}

export class ArchiveEngine {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("./archive-worker.ts", import.meta.url), {
        type: "module",
      });
      this.worker.onmessage = (event: MessageEvent) => {
        const msg = event.data;
        const call = this.pending.get(msg.id);
        if (!call) return;

        if (msg.type === "chunk" && call.onChunk) {
          const prev = call.chunkQueue ?? Promise.resolve();
          call.chunkQueue = prev.then(() => call.onChunk!(msg.chunk));
          return;
        }

        if (msg.type === "progress" && call.onProgress) {
          call.onProgress(msg.progress);
          return;
        }

        if (msg.type === "result") {
          this.pending.delete(msg.id);
          if (call.chunkQueue) {
            call.chunkQueue.then(
              () => call.resolve(msg.result),
              (err) => call.reject(err instanceof Error ? err : new Error(String(err))),
            );
          } else {
            call.resolve(msg.result);
          }
          return;
        }

        if (msg.type === "error") {
          this.pending.delete(msg.id);
          call.reject(new Error(msg.error || "Worker error"));
        }
      };

      this.worker.onerror = (err: ErrorEvent) => {
        const error = new Error(err.message || "Archive worker crashed");
        for (const call of this.pending.values()) {
          call.reject(error);
        }
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private call<T>(
    action: string,
    payload?: unknown,
    hooks?: {
      onChunk?: (chunk: ExtractedFilePayload) => void | Promise<void>;
      onProgress?: (progress: CompressProgress) => void;
    },
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve,
        reject,
        onChunk: hooks?.onChunk,
        onProgress: hooks?.onProgress,
      });
      worker.postMessage({ id, action, payload });
    });
  }

  openArchive(file?: File, password?: string, unwrapTar = true): Promise<OpenArchiveResult> {
    return this.call<OpenArchiveResult>("open", { file, password, unwrapTar });
  }

  extractSingle(
    rawPath: string,
    normalizedPath: string,
    password?: string,
  ): Promise<{ data: Uint8Array; name: string }> {
    return this.call<{ data: Uint8Array; name: string }>("extractSingle", {
      rawPath,
      normalizedPath,
      password,
    });
  }

  extractBatch(
    options: { rawPaths?: string[]; password?: string },
    onChunk: (chunk: ExtractedFilePayload) => void | Promise<void>,
  ): Promise<{ totalFiles: number; totalDirs: number }> {
    return this.call<{ totalFiles: number; totalDirs: number }>("extractBatch", options, {
      onChunk,
    });
  }

  compress(
    entries: WorkspaceEntry[],
    options: CompressOptions,
    onProgress?: (progress: CompressProgress) => void,
  ): Promise<CompressResult> {
    const serialized = entries.map((e) => ({
      path: e.path,
      isDir: e.isDir,
      file: e.file,
    }));
    return this.call<CompressResult>("compress", { entries: serialized, options }, { onProgress });
  }

  closeArchive(): Promise<void> {
    if (!this.worker) return Promise.resolve();
    return this.call<void>("close");
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const call of this.pending.values()) {
      call.reject(new Error("Engine disposed"));
    }
    this.pending.clear();
  }
}

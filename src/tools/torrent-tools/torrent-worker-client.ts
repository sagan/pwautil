import type { InputTorrentFile } from "./torrent-engine";
import type {
  CreateTorrentOptions,
  CreateTorrentProgress,
  CreateTorrentResult,
  ParsedTorrent,
  VerifyTorrentOptions,
  VerifyTorrentProgress,
  VerifyTorrentResult,
} from "./torrent-types";
import type { TorrentWorkerRequest, TorrentWorkerResponse } from "./torrent.worker";

interface PendingJob {
  resolve: (result: any) => void;
  reject: (err: Error) => void;
  onProgress?: (progress: any) => void;
}

export class TorrentWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingJob>();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("./torrent.worker.ts", import.meta.url), {
        type: "module",
      });
      this.worker.onmessage = (event: MessageEvent<TorrentWorkerResponse>) => {
        const msg = event.data;
        const job = this.pending.get(msg.id);
        if (!job) return;
        if (msg.type === "progress" || msg.type === "verify-progress") {
          job.onProgress?.(msg.progress);
          return;
        }
        this.pending.delete(msg.id);
        if (msg.type === "result" || msg.type === "verify-result") {
          job.resolve(msg.result);
        } else {
          job.reject(new Error(msg.error));
        }
      };
      this.worker.onerror = (event) => {
        const err = new Error(event.message || "Torrent worker crashed");
        this.rejectAll(err);
        this.dispose();
      };
    }
    return this.worker;
  }

  private rejectAll(err: Error) {
    for (const job of this.pending.values()) {
      job.reject(err);
    }
    this.pending.clear();
  }

  createTorrent(
    files: InputTorrentFile[],
    options: CreateTorrentOptions,
    onProgress?: (progress: CreateTorrentProgress) => void,
  ): Promise<CreateTorrentResult> {
    const id = this.nextId++;
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      const req: TorrentWorkerRequest = {
        id,
        type: "create",
        files,
        options,
      };
      worker.postMessage(req);
    });
  }

  verifyTorrent(
    torrent: ParsedTorrent,
    localFiles: InputTorrentFile[],
    options: VerifyTorrentOptions,
    onProgress?: (progress: VerifyTorrentProgress) => void,
  ): Promise<VerifyTorrentResult> {
    const id = this.nextId++;
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      // Strip non-essential rawStructure before posting to worker for lower serialization overhead
      const leanTorrent: ParsedTorrent = { ...torrent, rawStructure: null };
      const req: TorrentWorkerRequest = {
        id,
        type: "verify",
        torrent: leanTorrent,
        localFiles,
        options,
      };
      worker.postMessage(req);
    });
  }

  cancel(reason = "CANCELLED") {
    if (this.worker) {
      this.dispose();
      this.rejectAll(new Error(reason));
    }
  }

  dispose() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

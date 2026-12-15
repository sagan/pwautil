import type {
  HashComputeResult,
  HashVerifyResult,
  PasswordHashOptions,
} from "./password-hash";
import type { WorkerRequest, WorkerResponse } from "./password-hash.worker";

interface PendingJob {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
}

class PasswordHashWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingJob>();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("./password-hash.worker.ts", import.meta.url), {
        type: "module",
      });
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        const job = this.pending.get(msg.id);
        if (!job) return;
        this.pending.delete(msg.id);
        if (msg.ok) {
          job.resolve(msg.result);
        } else {
          job.reject(new Error(msg.error));
        }
      };
      this.worker.onerror = (event) => {
        const err = new Error(event.message || "Password hash worker crashed");
        this.rejectAll(err);
        this.terminate();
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

  compute(options: PasswordHashOptions): Promise<HashComputeResult> {
    const id = this.nextId++;
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const req: WorkerRequest = { id, type: "compute", options };
      worker.postMessage(req);
    });
  }

  verify(password: string, hash: string): Promise<HashVerifyResult> {
    const id = this.nextId++;
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const req: WorkerRequest = { id, type: "verify", password, hash };
      worker.postMessage(req);
    });
  }

  cancelAll(reason = "Cancelled") {
    if (this.worker) {
      this.terminate();
      this.rejectAll(new Error(reason));
    }
  }

  terminate() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

export const passwordHashClient = new PasswordHashWorkerClient();

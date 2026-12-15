import {
  computePasswordHash,
  verifyPasswordHash,
  type HashComputeResult,
  type HashVerifyResult,
  type PasswordHashOptions,
} from "./password-hash";

export type WorkerRequest =
  | { id: number; type: "compute"; options: PasswordHashOptions }
  | { id: number; type: "verify"; password: string; hash: string };

export type WorkerResponse =
  | { id: number; type: "compute"; ok: true; result: HashComputeResult }
  | { id: number; type: "verify"; ok: true; result: HashVerifyResult }
  | { id: number; type: "error"; ok: false; error: string };

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === "compute") {
      const result = await computePasswordHash(req.options);
      const res: WorkerResponse = { id: req.id, type: "compute", ok: true, result };
      self.postMessage(res);
    } else if (req.type === "verify") {
      const result = await verifyPasswordHash(req.password, req.hash);
      const res: WorkerResponse = { id: req.id, type: "verify", ok: true, result };
      self.postMessage(res);
    }
  } catch (err) {
    const res: WorkerResponse = {
      id: req.id,
      type: "error",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(res);
  }
};

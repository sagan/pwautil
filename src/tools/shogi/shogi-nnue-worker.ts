/// <reference lib="webworker" />

interface InitMessage {
  type: "init";
  engineAsset: ArrayBuffer;
  microAsset: ArrayBuffer;
  softAsset: ArrayBuffer;
}

interface SearchMessage {
  type: "search";
  id: number;
  sfen: string;
  turn: "s" | "g";
  depth: number;
  movetimeMs: number;
}

interface DisposeMessage {
  type: "dispose";
}

type WorkerInMessage = InitMessage | SearchMessage | DisposeMessage;

interface MiniReply {
  ok: boolean;
  error?: string;
  result?: {
    bestmove: string;
    alternatives?: [number, string[]][];
    ponder?: string;
    elapsed_ms: number;
    score: number;
    depth: number;
    nodes: number;
    pv: string[];
  };
}

interface MiniExports {
  memory: WebAssembly.Memory;
  mini_engine_new(): number;
  mini_engine_free(handle: number): void;
  mini_engine_load_model(handle: number, ptr: number, len: number): number;
  mini_engine_request(handle: number, ptr: number): number;
  mini_engine_stop(handle: number): void;
  mini_alloc(size: number): number;
  mini_dealloc(ptr: number, size: number): void;
  mini_string_free(ptr: number): void;
}

const SOFT_HEAD_OFFSET = 3_714_274;

function decodeAssetJsToBytes(buf: ArrayBuffer): Uint8Array {
  const text = new TextDecoder().decode(buf);
  const firstQuote = text.indexOf('"');
  const lastQuote = text.lastIndexOf('"');
  if (firstQuote < 0 || lastQuote <= firstQuote) {
    throw new Error("Invalid asset module format");
  }
  const b64 = text.slice(firstQuote + 1, lastQuote);
  const fromBase64 = (
    Uint8Array as unknown as { fromBase64?: (input: string) => Uint8Array }
  ).fromBase64;
  if (typeof fromBase64 === "function") {
    return fromBase64(b64);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

class MiniEngineHost {
  private exports: MiniExports;
  private handle: number;

  static async create(wasmBytes: Uint8Array): Promise<MiniEngineHost> {
    const wasmCopy = new Uint8Array(wasmBytes.byteLength);
    wasmCopy.set(wasmBytes);
    const loaded = await WebAssembly.instantiate(wasmCopy.buffer, {
      env: { mini_now_ms: () => performance.now() },
    });
    const inst = (loaded as { instance?: WebAssembly.Instance }).instance ?? (loaded as unknown as WebAssembly.Instance);
    return new MiniEngineHost(inst.exports as unknown as MiniExports);
  }

  constructor(exports: MiniExports) {
    this.exports = exports;
    this.handle = exports.mini_engine_new() >>> 0;
    if (!this.handle) throw new Error("Failed to allocate Shogi NNUE engine");
  }

  private assertAlive(): void {
    if (!this.handle) throw new Error("Shogi NNUE engine has been disposed");
  }

  private readResponse(pointer: number): MiniReply {
    const ptr = pointer >>> 0;
    if (!ptr) throw new Error("Shogi engine returned null response");
    try {
      const memory = new Uint8Array(this.exports.memory.buffer);
      const end = memory.indexOf(0, ptr);
      if (end < 0) throw new Error("Shogi engine returned unterminated response");
      return JSON.parse(new TextDecoder().decode(memory.subarray(ptr, end))) as MiniReply;
    } finally {
      this.exports.mini_string_free(ptr);
    }
  }

  private withBytes(bytes: Uint8Array, call: (ptr: number) => number): MiniReply {
    this.assertAlive();
    const ptr = this.exports.mini_alloc(bytes.length) >>> 0;
    if (!ptr) throw new Error("Failed to allocate WASM memory for Shogi engine");
    try {
      new Uint8Array(this.exports.memory.buffer, ptr, bytes.length).set(bytes);
      return this.readResponse(call(ptr));
    } finally {
      this.exports.mini_dealloc(ptr, bytes.length);
    }
  }

  loadModel(bytes: Uint8Array): MiniReply {
    return this.withBytes(bytes, (ptr) =>
      this.exports.mini_engine_load_model(this.handle, ptr, bytes.length),
    );
  }

  request(req: Record<string, unknown>): MiniReply {
    const bytes = new TextEncoder().encode(JSON.stringify(req) + "\0");
    return this.withBytes(bytes, (ptr) => this.exports.mini_engine_request(this.handle, ptr));
  }

  dispose(): void {
    if (this.handle) {
      this.exports.mini_engine_free(this.handle);
      this.handle = 0;
    }
  }
}

let engine: MiniEngineHost | null = null;

function scoreToWinrate(score: number, mateIn: number | null): number {
  if (mateIn !== null) return mateIn > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-score / 600));
}

async function handleInit(msg: InitMessage): Promise<void> {
  try {
    if (engine) {
      engine.dispose();
      engine = null;
    }

    const wasmBytes = decodeAssetJsToBytes(msg.engineAsset);
    const modelBytes = decodeAssetJsToBytes(msg.microAsset);
    const softHead = decodeAssetJsToBytes(msg.softAsset);

    if (modelBytes.byteLength < SOFT_HEAD_OFFSET + softHead.byteLength) {
      throw new Error("Invalid KA2-2048 NNUE model payload size");
    }
    modelBytes.set(softHead, SOFT_HEAD_OFFSET);

    const host = await MiniEngineHost.create(wasmBytes);
    const loadReply = host.loadModel(modelBytes);
    if (!loadReply.ok) {
      host.dispose();
      throw new Error(loadReply.error || "Failed to load Shogi NNUE weights");
    }

    const cfgReply = host.request({ command: "configure", threads: 1, hash_mb: 16 });
    if (!cfgReply.ok) {
      host.dispose();
      throw new Error(cfgReply.error || "Failed to configure Shogi NNUE engine");
    }

    engine = host;
    self.postMessage({ type: "init-ok" });
  } catch (err) {
    self.postMessage({
      type: "init-error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function handleSearch(msg: SearchMessage): void {
  if (!engine) {
    self.postMessage({
      type: "search-error",
      id: msg.id,
      error: "Shogi NNUE engine not initialized",
    });
    return;
  }

  const t0 = performance.now();
  try {
    const posReply = engine.request({
      command: "set_position",
      sfen: msg.sfen,
      moves: [],
    });
    if (!posReply.ok) {
      throw new Error(posReply.error || "Failed to set Shogi SFEN position");
    }

    const searchReply = engine.request({
      command: "search",
      depth: Math.max(1, Math.min(64, Math.round(msg.depth))),
      movetime_ms: Math.max(50, Math.round(msg.movetimeMs)),
      multi_pv: 1,
    });
    if (!searchReply.ok || !searchReply.result) {
      throw new Error(searchReply.error || "Shogi NNUE search failed");
    }

    const r = searchReply.result;
    const bestmove = r.bestmove || r.pv?.[0] || "";
    if (!bestmove || bestmove === "resign" || bestmove === "win") {
      throw new Error(`Engine returned non-move result: ${bestmove || "empty"}`);
    }

    const rawScore = Number.isFinite(r.score) ? r.score : 0;
    const isMate = Math.abs(rawScore) > 31753;
    const mateIn = isMate
      ? Math.sign(rawScore) * Math.max(1, 32000 - Math.abs(rawScore))
      : null;
    const evalCp = isMate ? Math.sign(rawScore) * 10000 : rawScore;
    const winrateSide = scoreToWinrate(evalCp, mateIn);
    const winrateSente = msg.turn === "s" ? winrateSide : 1 - winrateSide;

    const durationMs = Math.max(1, Math.round(r.elapsed_ms || performance.now() - t0));
    const nodes = r.nodes ?? 0;
    const nps = Math.round((nodes * 1000) / durationMs);

    self.postMessage({
      type: "search-ok",
      id: msg.id,
      usi: bestmove,
      depth: r.depth ?? 0,
      evalCp,
      mateIn,
      winrateSente,
      nodes,
      nps,
      pv: Array.isArray(r.pv) ? r.pv : [bestmove],
      durationMs,
    });
  } catch (err) {
    self.postMessage({
      type: "search-error",
      id: msg.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

self.onmessage = (e: MessageEvent<WorkerInMessage>) => {
  const msg = e.data;
  if (msg.type === "init") {
    void handleInit(msg);
  } else if (msg.type === "search") {
    handleSearch(msg);
  } else if (msg.type === "dispose") {
    if (engine) {
      engine.dispose();
      engine = null;
    }
  }
};

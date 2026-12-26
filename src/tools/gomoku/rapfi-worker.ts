/// <reference lib="webworker" />

interface InitMessage {
  type: "init";
  rapfiJsText: string;
  rapfiWasm: ArrayBuffer;
  unxzWasm: ArrayBuffer;
  configData: ArrayBuffer;
  modelData: ArrayBuffer;
  freestyleNetData: ArrayBuffer;
}

interface SearchMessage {
  type: "search";
  id: number;
  board: number[][];
  side: 1 | 2;
  timeoutMs: number;
  maxDepth: number;
  maxNodes: number;
}

interface DisposeMessage {
  type: "dispose";
}

type WorkerInMessage = InitMessage | SearchMessage | DisposeMessage;

interface RapfiModule {
  FS: {
    writeFile(path: string, data: Uint8Array): void;
  };
  sendCommand(cmd: string): void;
  terminate(): void;
  _rapfiNodes?: () => number;
}

type RapfiFactory = (arg: Record<string, unknown>) => Promise<RapfiModule>;

let engine: RapfiModule | null = null;
let stdoutHandler: ((line: string) => void) | null = null;

/**
 * Wrap raw bytes into an uncompressed LZ4 frame (Block Independence, 4MB max block).
 * Header checksum byte 0x73 = (XXH32([0x60, 0x70], 0) >> 8) & 0xFF.
 */
function wrapLz4Uncompressed(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 4 * 1024 * 1024;
  const numBlocks = Math.ceil(raw.byteLength / MAX_BLOCK);
  const out = new Uint8Array(7 + raw.byteLength + numBlocks * 4 + 4);
  const view = new DataView(out.buffer);
  out[0] = 0x04;
  out[1] = 0x22;
  out[2] = 0x4d;
  out[3] = 0x18;
  out[4] = 0x60; // FLG: version=01, B.Indep=1
  out[5] = 0x70; // BD: max block size = 4MB
  out[6] = 0x73; // HC
  let pos = 7;
  for (let offset = 0; offset < raw.byteLength; offset += MAX_BLOCK) {
    const len = Math.min(MAX_BLOCK, raw.byteLength - offset);
    view.setUint32(pos, (len | 0x80000000) >>> 0, true);
    pos += 4;
    out.set(raw.subarray(offset, offset + len), pos);
    pos += len;
  }
  view.setUint32(pos, 0, true);
  return out;
}

async function decompressXz(unxzWasm: ArrayBuffer, xzData: Uint8Array): Promise<Uint8Array> {
  const { instance } = await WebAssembly.instantiate(unxzWasm, {
    env: {
      emscripten_notify_memory_growth() {
        // no-op
      },
    },
  });
  const exports = instance.exports as {
    memory: WebAssembly.Memory;
    _initialize: () => void;
    malloc: (size: number) => number;
    free: (ptr: number) => void;
    unpack: (inPtr: number, inLen: number, outPtr: number, outCap: number) => number;
  };

  exports._initialize();
  const maxOut = 16 * 1024 * 1024;
  const inPtr = exports.malloc(xzData.byteLength);
  const outPtr = exports.malloc(maxOut);
  if (!inPtr || !outPtr) {
    throw new Error("Failed to allocate memory for XZ decompression");
  }
  try {
    new Uint8Array(exports.memory.buffer, inPtr, xzData.byteLength).set(xzData);
    const outLen = exports.unpack(inPtr, xzData.byteLength, outPtr, maxOut);
    if (outLen <= 0) {
      throw new Error(`XZ decompression failed (code ${outLen})`);
    }
    return new Uint8Array(exports.memory.buffer.slice(outPtr, outPtr + outLen));
  } finally {
    exports.free(inPtr);
    exports.free(outPtr);
  }
}

function evalToWinrate(evalScore: number, mateIn: number | null): number {
  if (mateIn !== null) {
    return mateIn > 0 ? 1 : 0;
  }
  return 1 / (1 + Math.exp(-evalScore / 200));
}

function parseMessageLine(
  line: string,
  stats: {
    depth: number;
    selDepth: number;
    evalScore: number;
    mateIn: number | null;
    nodes: number;
    speed: number;
    hasEval: boolean;
  },
): void {
  if (!line.startsWith("MESSAGE ")) return;

  const depthMatch = line.match(/Depth\s+(\d+)(?:-(\d+))?/);
  if (depthMatch) {
    stats.depth = parseInt(depthMatch[1], 10);
    stats.selDepth = depthMatch[2] ? parseInt(depthMatch[2], 10) : stats.depth;
  }

  const evalMatch = line.match(/Eval\s+([+-]?M\d+|[+-]?\d+)/);
  if (evalMatch) {
    const raw = evalMatch[1];
    stats.hasEval = true;
    if (raw.includes("M")) {
      const sign = raw.startsWith("-") ? -1 : 1;
      const plies = parseInt(raw.replace(/[+-]?M/, ""), 10) || 1;
      stats.mateIn = sign * plies;
      stats.evalScore = sign * 10000;
    } else {
      stats.mateIn = null;
      stats.evalScore = parseInt(raw, 10);
    }
  }

  const speedMatch = line.match(/Speed\s+(\d+)/);
  if (speedMatch) {
    stats.speed = parseInt(speedMatch[1], 10);
  }

  const nodeMatch = line.match(/Node\s+(\d+(?:\.\d+)?)([KMG]?)/);
  if (nodeMatch) {
    const base = parseFloat(nodeMatch[1]);
    const unit = nodeMatch[2];
    const mult = unit === "G" ? 1e9 : unit === "M" ? 1e6 : unit === "K" ? 1e3 : 1;
    stats.nodes = Math.round(base * mult);
  }
}

async function handleInit(msg: InitMessage): Promise<void> {
  try {
    if (engine) {
      try {
        engine.terminate();
      } catch {
        // ignore
      }
      engine = null;
    }

    const netRaw = await decompressXz(msg.unxzWasm, new Uint8Array(msg.freestyleNetData));
    const netLz4 = wrapLz4Uncompressed(netRaw);
    const cfgBytes = new Uint8Array(msg.configData);
    const modelBytes = new Uint8Array(msg.modelData);
    const wasmBytes = new Uint8Array(msg.rapfiWasm);

    const createRapfi = new Function(`${msg.rapfiJsText}\nreturn Rapfi;`)() as RapfiFactory;
    let nnueLoaded = false;

    const mod = await createRapfi({
      instantiateWasm(
        imports: WebAssembly.Imports,
        successCallback: (instance: WebAssembly.Instance) => void,
      ) {
        WebAssembly.instantiate(wasmBytes, imports)
          .then((result) => successCallback(result.instance))
          .catch((err) => {
            self.postMessage({
              type: "init-error",
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return {};
      },
      preRun: [
        (m: RapfiModule) => {
          m.FS.writeFile("config.toml", cfgBytes);
          m.FS.writeFile("model210901.bin", modelBytes);
          m.FS.writeFile("freestyle.bin.lz4", netLz4);
        },
      ],
      onReceiveStdout: (line: string) => {
        if (line.includes("weight loaded")) {
          nnueLoaded = true;
        }
        stdoutHandler?.(line);
      },
      onReceiveStderr: () => {
        // ignore verbose stderr
      },
    });

    engine = mod;
    mod.sendCommand("START 15");
    mod.sendCommand("INFO rule 0");
    mod.sendCommand("INFO max_memory 67108864");

    self.postMessage({ type: "init-ok", nnueLoaded });
  } catch (err) {
    self.postMessage({
      type: "init-error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function handleSearch(msg: SearchMessage): void {
  if (!engine) {
    self.postMessage({ type: "search-error", id: msg.id, error: "Rapfi engine not initialized" });
    return;
  }

  const t0 = performance.now();
  const stats = {
    depth: 0,
    selDepth: 0,
    evalScore: 0,
    mateIn: null as number | null,
    nodes: 0,
    speed: 0,
    hasEval: false,
  };

  let bestMove: [number, number] | null = null;
  let errorMsg: string | null = null;

  stdoutHandler = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("MESSAGE ")) {
      parseMessageLine(trimmed, stats);
      return;
    }
    if (trimmed.startsWith("ERROR ")) {
      errorMsg = trimmed;
      return;
    }
    const coordMatch = trimmed.match(/^(\d+),(\d+)$/);
    if (coordMatch) {
      const x = parseInt(coordMatch[1], 10);
      const y = parseInt(coordMatch[2], 10);
      bestMove = [y, x];
    }
  };

  try {
    engine.sendCommand("INFO rule 0");
    engine.sendCommand(`INFO timeout_turn ${Math.max(50, Math.round(msg.timeoutMs))}`);
    engine.sendCommand("INFO timeout_match 10000000");
    engine.sendCommand("INFO time_left 10000000");
    engine.sendCommand(`INFO max_depth ${msg.maxDepth > 0 ? msg.maxDepth : 99}`);
    engine.sendCommand(`INFO max_node ${msg.maxNodes > 0 ? msg.maxNodes : 0}`);

    const ownMoves: string[] = [];
    const oppMoves: string[] = [];
    const size = msg.board.length;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const st = msg.board[r][c];
        if (st === msg.side) {
          ownMoves.push(`${c},${r},1`);
        } else if (st !== 0) {
          oppMoves.push(`${c},${r},2`);
        }
      }
    }

    // Gomocup BOARD requires alternating move order ending with opponent's stone (field 2),
    // otherwise Rapfi infers the wrong side-to-move from the last entry.
    const lines: string[] = [];
    let iOwn = 0;
    let iOpp = 0;
    let takeOwn = ownMoves.length >= oppMoves.length;
    while (iOwn < ownMoves.length || iOpp < oppMoves.length) {
      if (takeOwn && iOwn < ownMoves.length) {
        lines.push(ownMoves[iOwn++]);
      } else if (!takeOwn && iOpp < oppMoves.length) {
        lines.push(oppMoves[iOpp++]);
      } else if (iOwn < ownMoves.length) {
        lines.push(ownMoves[iOwn++]);
      } else {
        lines.push(oppMoves[iOpp++]);
      }
      takeOwn = !takeOwn;
    }
    if (oppMoves.length > 0 && lines.length > 1 && lines[lines.length - 1].endsWith(",1")) {
      for (let i = lines.length - 2; i >= 0; i--) {
        if (lines[i].endsWith(",2")) {
          const [lastOpp] = lines.splice(i, 1);
          lines.push(lastOpp);
          break;
        }
      }
    }

    if (lines.length === 0) {
      engine.sendCommand("BEGIN");
    } else {
      engine.sendCommand(`BOARD\n${lines.join("\n")}\nDONE`);
    }

    const durationMs = Math.max(1, Math.round(performance.now() - t0));
    const exactNodes =
      typeof engine._rapfiNodes === "function" ? Math.round(engine._rapfiNodes()) : stats.nodes;
    const nodes = exactNodes > 0 ? exactNodes : stats.nodes;
    const speed = stats.speed > 0 ? stats.speed : Math.round((nodes * 1000) / durationMs);

    if (!bestMove) {
      self.postMessage({
        type: "search-error",
        id: msg.id,
        error: errorMsg ?? "Rapfi did not return a move",
      });
      return;
    }

    const winrateSide = stats.hasEval ? evalToWinrate(stats.evalScore, stats.mateIn) : 0.5;
    const winrateBlack = msg.side === 1 ? winrateSide : 1 - winrateSide;

    self.postMessage({
      type: "search-ok",
      id: msg.id,
      move: bestMove,
      depth: stats.depth,
      selDepth: stats.selDepth,
      evalScore: stats.evalScore,
      mateIn: stats.mateIn,
      winrateBlack,
      nodes,
      speed,
      durationMs,
    });
  } catch (err) {
    self.postMessage({
      type: "search-error",
      id: msg.id,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    stdoutHandler = null;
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
      try {
        engine.terminate();
      } catch {
        // ignore
      }
      engine = null;
    }
  }
};

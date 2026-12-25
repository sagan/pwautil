/// <reference lib="webworker" />

interface InitMessage {
  type: "init";
  engineJsText: string;
  engineWasm: ArrayBuffer;
  nnueGzData: ArrayBuffer;
}

interface SearchMessage {
  type: "search";
  id: number;
  fen: string;
  turn: "r" | "b";
  skillLevel: number;
  movetimeMs: number;
  depth: number;
}

interface StopMessage {
  type: "stop";
}

interface DisposeMessage {
  type: "dispose";
}

type WorkerInMessage = InitMessage | SearchMessage | StopMessage | DisposeMessage;

interface KuihuaFishModule {
  FS: {
    writeFile(path: string, data: Uint8Array): void;
  };
  postMessage(cmd: string): void;
  addMessageListener(listener: (line: string) => void): void;
  removeMessageListener(listener: (line: string) => void): void;
}

type KuihuaFishFactory = (arg: Record<string, unknown>) => Promise<KuihuaFishModule>;

const DEFAULT_NNUE_PATH = "/xiangqi-c07e94a5c7cb.nnue";

let engine: KuihuaFishModule | null = null;
let activeLineHandler: ((line: string) => void) | null = null;

async function decompressGzip(data: ArrayBuffer): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Browser does not support DecompressionStream('gzip')");
  }
  const ds = new DecompressionStream("gzip");
  const stream = new Blob([data]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function cpToWinrate(cp: number, mateIn: number | null): number {
  if (mateIn !== null) return mateIn > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-cp / 320));
}

async function handleInit(msg: InitMessage): Promise<void> {
  try {
    engine = null;
    activeLineHandler = null;

    const nnueBytes = await decompressGzip(msg.nnueGzData);
    const wasmBytes = new Uint8Array(msg.engineWasm);

    const createKuihuaFish = new Function(
      `${msg.engineJsText}\nreturn KuihuaFish;`,
    )() as KuihuaFishFactory;

    const mod = await createKuihuaFish({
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
        (m: KuihuaFishModule) => {
          m.FS.writeFile(DEFAULT_NNUE_PATH, nnueBytes);
        },
      ],
    });

    await new Promise<void>((resolve, reject) => {
      let stage: "uci" | "ready" = "uci";
      const timer = setTimeout(() => {
        mod.removeMessageListener(onLine);
        reject(new Error("Pikafish initialization timed out"));
      }, 20000);

      const onLine = (raw: string) => {
        const line = String(raw ?? "").trim();
        if (!line) return;
        if (stage === "uci" && line === "uciok") {
          stage = "ready";
          mod.postMessage("setoption name Hash value 16");
          mod.postMessage("isready");
        } else if (stage === "ready" && line === "readyok") {
          clearTimeout(timer);
          mod.removeMessageListener(onLine);
          resolve();
        }
      };

      mod.addMessageListener(onLine);
      mod.postMessage("uci");
    });

    mod.addMessageListener((raw: string) => {
      const line = String(raw ?? "").trim();
      if (line) activeLineHandler?.(line);
    });

    engine = mod;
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
      error: "Pikafish engine not initialized",
    });
    return;
  }

  const t0 = performance.now();
  const stats = {
    depth: 0,
    selDepth: 0,
    evalCp: 0,
    mateIn: null as number | null,
    nodes: 0,
    nps: 0,
    pv: [] as string[],
  };

  activeLineHandler = (line: string) => {
    if (line.startsWith("info ")) {
      const tokens = line.split(/\s+/);
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok === "depth" && i + 1 < tokens.length) {
          const v = parseInt(tokens[++i], 10);
          if (Number.isFinite(v)) stats.depth = v;
        } else if (tok === "seldepth" && i + 1 < tokens.length) {
          const v = parseInt(tokens[++i], 10);
          if (Number.isFinite(v)) stats.selDepth = v;
        } else if (tok === "nodes" && i + 1 < tokens.length) {
          const v = parseInt(tokens[++i], 10);
          if (Number.isFinite(v)) stats.nodes = v;
        } else if (tok === "nps" && i + 1 < tokens.length) {
          const v = parseInt(tokens[++i], 10);
          if (Number.isFinite(v)) stats.nps = v;
        } else if (tok === "score" && i + 2 < tokens.length) {
          const kind = tokens[++i];
          const val = parseInt(tokens[++i], 10);
          if (Number.isFinite(val)) {
            if (kind === "cp") {
              stats.evalCp = val;
              stats.mateIn = null;
            } else if (kind === "mate") {
              stats.mateIn = val;
              stats.evalCp = val >= 0 ? 10000 : -10000;
            }
          }
        } else if (tok === "pv") {
          stats.pv = tokens.slice(i + 1);
          break;
        }
      }
      return;
    }

    if (line.startsWith("bestmove ")) {
      activeLineHandler = null;
      const uci = line.split(/\s+/)[1] || "";
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      if (!uci || uci === "(none)") {
        self.postMessage({
          type: "search-error",
          id: msg.id,
          error: "Pikafish did not return a legal move",
        });
        return;
      }

      const winrateSide = cpToWinrate(stats.evalCp, stats.mateIn);
      const winrateRed = msg.turn === "r" ? winrateSide : 1 - winrateSide;

      self.postMessage({
        type: "search-ok",
        id: msg.id,
        uci,
        depth: stats.depth,
        selDepth: stats.selDepth || stats.depth,
        evalCp: stats.evalCp,
        mateIn: stats.mateIn,
        winrateRed,
        nodes: stats.nodes,
        nps: stats.nps || Math.round((stats.nodes * 1000) / durationMs),
        pv: stats.pv,
        durationMs,
      });
    }
  };

  try {
    engine.postMessage(`setoption name Skill Level value ${msg.skillLevel}`);
    engine.postMessage(`position fen ${msg.fen}`);
    engine.postMessage(`go movetime ${Math.max(50, Math.round(msg.movetimeMs))} depth ${msg.depth}`);
  } catch (err) {
    activeLineHandler = null;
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
  } else if (msg.type === "stop") {
    try {
      engine?.postMessage("stop");
    } catch {
      // ignore
    }
  } else if (msg.type === "dispose") {
    activeLineHandler = null;
    try {
      engine?.postMessage("quit");
    } catch {
      // ignore
    }
    engine = null;
  }
};

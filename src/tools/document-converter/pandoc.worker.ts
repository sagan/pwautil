import { createPandocInstance, type PandocInstance } from "pandoc-wasm/core";
import type { ConvertFiles, ConvertOptions, PandocWarning } from "pandoc-wasm";
import { guessMimeFromPath } from "./pandoc-formats";

export interface WorkerInputFile {
  name: string;
  data: string | ArrayBuffer;
  mime?: string;
}

export interface WorkerOutputFile {
  name: string;
  data: ArrayBuffer;
  mime: string;
}

export type PandocWorkerRequest =
  | {
      type: "init";
      id: number;
      wasmBuffer: ArrayBuffer;
    }
  | {
      type: "convert";
      id: number;
      options: ConvertOptions;
      stdin: string | null;
      files: WorkerInputFile[];
      outputMime?: string;
    };

export type PandocWorkerResponse =
  | {
      type: "init-result";
      id: number;
      ok: true;
      version: string;
      inputFormats: string[];
      outputFormats: string[];
    }
  | {
      type: "init-result";
      id: number;
      ok: false;
      error: string;
    }
  | {
      type: "convert-result";
      id: number;
      ok: true;
      stdout: string;
      stderr: string;
      warnings: PandocWarning[];
      outputFile: WorkerOutputFile | null;
      mediaFiles: WorkerOutputFile[];
    }
  | {
      type: "convert-result";
      id: number;
      ok: false;
      error: string;
    };

let pandocInstance: PandocInstance | null = null;

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message || String(err);
  return String(err);
}

self.onmessage = async (event: MessageEvent<PandocWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === "init") {
    try {
      pandocInstance = await createPandocInstance(msg.wasmBuffer);
      const version = pandocInstance.query({ query: "version" });
      const inputFormats = pandocInstance.query({ query: "input-formats" });
      const outputFormats = pandocInstance.query({ query: "output-formats" });
      const reply: PandocWorkerResponse = {
        type: "init-result",
        id: msg.id,
        ok: true,
        version,
        inputFormats,
        outputFormats,
      };
      self.postMessage(reply);
    } catch (err) {
      pandocInstance = null;
      const reply: PandocWorkerResponse = {
        type: "init-result",
        id: msg.id,
        ok: false,
        error: formatError(err),
      };
      self.postMessage(reply);
    }
    return;
  }

  if (msg.type === "convert") {
    if (!pandocInstance) {
      const reply: PandocWorkerResponse = {
        type: "convert-result",
        id: msg.id,
        ok: false,
        error: "Pandoc WASM engine is not initialized.",
      };
      self.postMessage(reply);
      return;
    }

    try {
      const fileMap: ConvertFiles = {};
      for (const f of msg.files) {
        if (typeof f.data === "string") {
          fileMap[f.name] = f.data;
        } else {
          fileMap[f.name] = new Blob([f.data], { type: f.mime || "application/octet-stream" });
        }
      }

      const result = await pandocInstance.convert(msg.options, msg.stdin, fileMap);
      const transferables: Transferable[] = [];

      let outputFile: WorkerOutputFile | null = null;
      const outName = typeof msg.options["output-file"] === "string" ? msg.options["output-file"] : null;
      if (outName && result.files && result.files[outName]) {
        const entry = result.files[outName];
        let buf: ArrayBuffer;
        if (typeof entry === "string") {
          buf = new TextEncoder().encode(entry).buffer;
        } else {
          buf = await entry.arrayBuffer();
        }
        outputFile = {
          name: outName,
          data: buf,
          mime: msg.outputMime || guessMimeFromPath(outName),
        };
        transferables.push(buf);
      }

      const mediaFiles: WorkerOutputFile[] = [];
      if (result.mediaFiles) {
        for (const [name, blob] of Object.entries(result.mediaFiles)) {
          const buf = await blob.arrayBuffer();
          mediaFiles.push({
            name,
            data: buf,
            mime: guessMimeFromPath(name),
          });
          transferables.push(buf);
        }
      }

      const reply: PandocWorkerResponse = {
        type: "convert-result",
        id: msg.id,
        ok: true,
        stdout: result.stdout || "",
        stderr: result.stderr || "",
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
        outputFile,
        mediaFiles,
      };
      self.postMessage(reply, transferables);
    } catch (err) {
      const reply: PandocWorkerResponse = {
        type: "convert-result",
        id: msg.id,
        ok: false,
        error: formatError(err),
      };
      self.postMessage(reply);
    }
  }
};

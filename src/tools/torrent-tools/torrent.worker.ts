import { createTorrent, type InputTorrentFile } from "./torrent-engine";
import { verifyTorrent } from "./torrent-verify";
import type {
  CreateTorrentOptions,
  CreateTorrentProgress,
  CreateTorrentResult,
  ParsedTorrent,
  VerifyTorrentOptions,
  VerifyTorrentProgress,
  VerifyTorrentResult,
} from "./torrent-types";

export type TorrentWorkerRequest =
  | {
      id: number;
      type: "create";
      files: InputTorrentFile[];
      options: CreateTorrentOptions;
    }
  | {
      id: number;
      type: "verify";
      torrent: ParsedTorrent;
      localFiles: InputTorrentFile[];
      options: VerifyTorrentOptions;
    };

export type TorrentWorkerResponse =
  | { id: number; type: "progress"; progress: CreateTorrentProgress }
  | { id: number; type: "verify-progress"; progress: VerifyTorrentProgress }
  | { id: number; type: "result"; ok: true; result: CreateTorrentResult }
  | { id: number; type: "verify-result"; ok: true; result: VerifyTorrentResult }
  | { id: number; type: "error"; ok: false; error: string };

self.onmessage = async (event: MessageEvent<TorrentWorkerRequest>) => {
  const req = event.data;

  try {
    if (req.type === "create") {
      const result = await createTorrent(req.files, req.options, (progress) => {
        const msg: TorrentWorkerResponse = {
          id: req.id,
          type: "progress",
          progress,
        };
        self.postMessage(msg);
      });

      const res: TorrentWorkerResponse = {
        id: req.id,
        type: "result",
        ok: true,
        result,
      };
      self.postMessage(res, [result.data.buffer]);
      return;
    }

    if (req.type === "verify") {
      const result = await verifyTorrent(
        req.torrent,
        req.localFiles,
        req.options,
        (progress) => {
          const msg: TorrentWorkerResponse = {
            id: req.id,
            type: "verify-progress",
            progress,
          };
          self.postMessage(msg);
        },
      );

      const res: TorrentWorkerResponse = {
        id: req.id,
        type: "verify-result",
        ok: true,
        result,
      };
      self.postMessage(res);
    }
  } catch (err) {
    const res: TorrentWorkerResponse = {
      id: req.id,
      type: "error",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(res);
  }
};

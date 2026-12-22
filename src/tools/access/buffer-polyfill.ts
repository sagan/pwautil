import { Buffer } from "buffer";

const g = globalThis as Record<string, unknown>;

if (typeof g.global === "undefined") {
  g.global = globalThis;
}

if (typeof g.Buffer === "undefined") {
  g.Buffer = Buffer;
}

if (typeof g.process === "undefined") {
  g.process = {
    browser: true,
    env: {},
    version: "v20.0.0",
    versions: {},
    nextTick(fn: (...args: unknown[]) => void, ...args: unknown[]) {
      queueMicrotask(() => fn(...args));
    },
  };
}

export { Buffer };

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { VitePWA } from "vite-plugin-pwa";

const nodeRequire = createRequire(import.meta.url);

function readPkgVersion(pkgName: string): string {
  try {
    const pkgPath = path.resolve("node_modules", pkgName, "package.json");
    return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version || "latest";
  } catch {
    return "latest";
  }
}

/**
 * `@superdoc/docx-engine` ships a pre-built, already-minified ~23 MB ESM bundle.
 * Parsing and re-minifying it through Rollup/esbuild spikes build RAM to >5 GB
 * (OOMing on Cloudflare Workers' 2 GB Node heap). Externalize it on build and
 * copy its self-contained `dist-cdn` ESM + worker assets (which use SuperDoc's
 * shared global Vue runtime and have no bare module specifiers) into
 * `dist/assets/docx-engine/`.
 */
function externalizeDocxEngine(): Plugin {
  const version = readPkgVersion("@superdoc/docx-engine");
  const relDir = `assets/docx-engine/${version}-cdn`;
  const publicUrl = `/${relDir}/docx-engine.es.js`;
  let outDir = "dist";

  return {
    name: "externalize-docx-engine",
    apply: "build",
    enforce: "pre",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    resolveId(id) {
      if (id === "@superdoc/docx-engine") {
        return { id: publicUrl, external: true };
      }
      return null;
    },
    writeBundle() {
      const srcDist = path.resolve("node_modules/@superdoc/docx-engine/dist-cdn");
      const targetDir = path.resolve(outDir, relDir);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.copyFileSync(
        path.join(srcDist, "docx-engine.es.js"),
        path.join(targetDir, "docx-engine.es.js"),
      );
      const srcAssets = path.join(srcDist, "assets");
      if (fs.existsSync(srcAssets)) {
        fs.cpSync(srcAssets, path.join(targetDir, "assets"), { recursive: true });
      }
    },
  };
}

/**
 * `mermaid` pulls in `elkjs`, `cytoscape`, `d3`, `dagre-d3-es`, `chevrotain`,
 * and 60+ diagram chunks. Re-bundling and re-minifying them through Rollup/esbuild
 * pushes build heap above Cloudflare Workers' 2 GB Node limit (OOM).
 * Externalize `mermaid` on build and copy its pre-built, self-contained,
 * already-minified ESM bundle (`mermaid.esm.min.mjs` + `chunks/mermaid.esm.min/`)
 * into `dist/assets/mermaid/<version>/`.
 */
function externalizeMermaid(): Plugin {
  const version = readPkgVersion("mermaid");
  const relDir = `assets/mermaid/${version}`;
  const publicUrl = `/${relDir}/mermaid.esm.min.mjs`;
  let outDir = "dist";

  return {
    name: "externalize-mermaid",
    apply: "build",
    enforce: "pre",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    resolveId(id) {
      if (id === "mermaid") {
        return { id: publicUrl, external: true };
      }
      return null;
    },
    writeBundle() {
      const srcDist = path.resolve("node_modules/mermaid/dist");
      const targetDir = path.resolve(outDir, relDir);
      const targetChunksDir = path.join(targetDir, "chunks/mermaid.esm.min");
      fs.mkdirSync(targetChunksDir, { recursive: true });
      fs.copyFileSync(
        path.join(srcDist, "mermaid.esm.min.mjs"),
        path.join(targetDir, "mermaid.esm.min.mjs"),
      );
      const srcChunksDir = path.join(srcDist, "chunks/mermaid.esm.min");
      if (fs.existsSync(srcChunksDir)) {
        fs.cpSync(srcChunksDir, targetChunksDir, {
          recursive: true,
          filter: (src) => !src.endsWith(".map"),
        });
      }
    },
  };
}

/**
 * Externalize large, self-contained, pre-built browser vendor bundles so Rollup
 * does not parse them into huge ASTs and re-minify them during production builds
 * (which otherwise pushes peak heap past Cloudflare Workers' 2 GB Node limit):
 * - `elkjs/lib/elk.bundled.js` (1.58 MB GWT-compiled layout engine used by `beautiful-mermaid`)
 * - `prettier/standalone` & `prettier/plugins/*` (2.30 MB of pre-minified standalone ESM modules)
 * - `pdfjs-dist` & `superdoc-pdfjs-runtime/build/pdf.mjs` (pre-minified `pdf.min.mjs`)
 * - `superdoc`'s `pdf-worker-inline-*.mjs` (1.28 MB pre-minified inline worker string)
 * - `opencc-js` (1.19 MB pre-minified dictionary ESM bundle)
 * - `jimp` (715 KB pre-minified browser ESM bundle)
 *
 * Emitted as `.js` files under `dist/assets/vendor-ext/` so Workbox precaches them
 * for full offline PWA support, matching the previous bundled behavior.
 */
function externalizePrebuiltVendors(): Plugin {
  const prettierVersion = readPkgVersion("prettier");
  const pdfjsVersion = readPkgVersion("pdfjs-dist");
  const superdocPdfjsVersion = readPkgVersion("superdoc-pdfjs-runtime");
  const superdocVersion = readPkgVersion("superdoc");
  const openccVersion = readPkgVersion("opencc-js");
  const jimpVersion = readPkgVersion("jimp");

  let elkSrcPath = "";
  let elkVersion = "latest";
  try {
    try {
      const bmReq = createRequire(nodeRequire.resolve("beautiful-mermaid/package.json"));
      elkSrcPath = bmReq.resolve("elkjs/lib/elk.bundled.js");
    } catch {
      elkSrcPath = nodeRequire.resolve("elkjs/lib/elk.bundled.js");
    }
    const elkPkgPath = path.resolve(path.dirname(elkSrcPath), "../package.json");
    elkVersion = JSON.parse(fs.readFileSync(elkPkgPath, "utf8")).version || "latest";
  } catch {
    elkSrcPath = "";
  }

  const elkRelPath = `assets/vendor-ext/elkjs/${elkVersion}/elk.bundled.js`;
  const pdfjsRelPath = `assets/vendor-ext/pdfjs/${pdfjsVersion}/pdf.min.js`;
  const superdocPdfjsRelPath = `assets/vendor-ext/superdoc-pdfjs/${superdocPdfjsVersion}/pdf.min.js`;
  const openccRelPath = `assets/vendor-ext/opencc/${openccVersion}/full.js`;
  const jimpRelPath = `assets/vendor-ext/jimp/${jimpVersion}/index.js`;

  let outDir = "dist";
  let usedElk = false;
  let usedPdfjs = false;
  let usedSuperdocPdfjs = false;
  let usedOpencc = false;
  let usedJimp = false;
  let usedPrettierStandalone = false;
  const usedPrettierPlugins = new Set<string>();
  const usedSuperdocInlineWorkers = new Map<string, string>(); // srcFile -> relPath

  return {
    name: "externalize-prebuilt-vendors",
    apply: "build",
    enforce: "pre",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    resolveId(id, importer) {
      if (id === "elkjs/lib/elk.bundled.js" && elkSrcPath) {
        usedElk = true;
        return { id: `/${elkRelPath}`, external: true };
      }
      if (id === "prettier/standalone") {
        usedPrettierStandalone = true;
        return { id: `/assets/vendor-ext/prettier/${prettierVersion}/standalone.js`, external: true };
      }
      if (id.startsWith("prettier/plugins/")) {
        const pluginName = id.slice("prettier/plugins/".length);
        const srcFile = path.resolve("node_modules/prettier/plugins", `${pluginName}.mjs`);
        if (fs.existsSync(srcFile)) {
          usedPrettierPlugins.add(pluginName);
          return {
            id: `/assets/vendor-ext/prettier/${prettierVersion}/plugins/${pluginName}.js`,
            external: true,
          };
        }
      }
      if (id === "pdfjs-dist") {
        usedPdfjs = true;
        return { id: `/${pdfjsRelPath}`, external: true };
      }
      if (id === "superdoc-pdfjs-runtime/build/pdf.mjs") {
        usedSuperdocPdfjs = true;
        return { id: `/${superdocPdfjsRelPath}`, external: true };
      }
      if (
        importer &&
        importer.includes("node_modules/superdoc/dist/chunks/") &&
        /^\.\/pdf-worker-inline-[^/]+\.mjs$/.test(id)
      ) {
        const srcFile = path.resolve(path.dirname(importer), id);
        if (fs.existsSync(srcFile)) {
          const jsName = path.basename(srcFile, ".mjs") + ".js";
          const relPath = `assets/vendor-ext/superdoc-pdf-worker/${superdocVersion}/${jsName}`;
          usedSuperdocInlineWorkers.set(srcFile, relPath);
          return { id: `/${relPath}`, external: true };
        }
      }
      if (id === "opencc-js") {
        usedOpencc = true;
        return { id: `/${openccRelPath}`, external: true };
      }
      if (id === "jimp") {
        usedJimp = true;
        return { id: `/${jimpRelPath}`, external: true };
      }
      return null;
    },
    writeBundle() {
      if (usedElk && elkSrcPath) {
        const dest = path.resolve(outDir, elkRelPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const raw = fs.readFileSync(elkSrcPath, "utf8");
        const wrapped =
          "const module = { exports: {} };\n" +
          "const exports = module.exports;\n" +
          "const define = undefined;\n" +
          raw +
          "\nexport default module.exports;\n";
        fs.writeFileSync(dest, wrapped);
      }

      if (usedPrettierStandalone) {
        const dest = path.resolve(outDir, `assets/vendor-ext/prettier/${prettierVersion}/standalone.js`);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.resolve("node_modules/prettier/standalone.mjs"), dest);
      }

      for (const pluginName of usedPrettierPlugins) {
        const dest = path.resolve(
          outDir,
          `assets/vendor-ext/prettier/${prettierVersion}/plugins/${pluginName}.js`,
        );
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.resolve("node_modules/prettier/plugins", `${pluginName}.mjs`), dest);
      }

      if (usedPdfjs) {
        const dest = path.resolve(outDir, pdfjsRelPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.resolve("node_modules/pdfjs-dist/build/pdf.min.mjs"), dest);
      }

      if (usedSuperdocPdfjs) {
        const dest = path.resolve(outDir, superdocPdfjsRelPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.resolve("node_modules/superdoc-pdfjs-runtime/build/pdf.min.mjs"), dest);
      }

      for (const [srcFile, relPath] of usedSuperdocInlineWorkers) {
        const dest = path.resolve(outDir, relPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(srcFile, dest);
      }

      if (usedOpencc) {
        const dest = path.resolve(outDir, openccRelPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.resolve("node_modules/opencc-js/dist/esm/full.js"), dest);
      }

      if (usedJimp) {
        const dest = path.resolve(outDir, jimpRelPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const raw = fs.readFileSync(path.resolve("node_modules/jimp/dist/browser/index.js"), "utf8");
        fs.writeFileSync(dest, raw.replace(/\n?\/\/# sourceMappingURL=[^\n]+/g, ""));
      }
    },
  };
}

/**
 * `ocr-engine.ts` downloads and caches `ort-wasm-simd-threaded.jsep.wasm` (29 MB)
 * from CDN at runtime and passes `wasmBinary` directly to onnxruntime-web.
 * Rewrite the unused fallback `new URL("ort-wasm-simd-threaded.jsep.wasm", import.meta.url)`
 * inside `onnxruntime-web` so Vite does not emit a 29 MB asset (which also exceeds
 * Cloudflare Workers Static Assets' 25 MiB per-file limit).
 */
function externalizeOrtWasmAsset(): Plugin {
  const ortVersion = readPkgVersion("onnxruntime-web");
  const cdnBase = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/`;
  const targetPattern = /new URL\((["'])(ort-wasm-simd-threaded\.(?:jsep|asyncify)\.wasm)\1,\s*import\.meta\.url\)/g;

  return {
    name: "externalize-ort-wasm-asset",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (
        (!id.includes("onnxruntime-web") && !id.includes("@huggingface/transformers")) ||
        (!code.includes("ort-wasm-simd-threaded.jsep.wasm") &&
          !code.includes("ort-wasm-simd-threaded.asyncify.wasm"))
      ) {
        return null;
      }
      const replaced = code.replace(targetPattern, (_m, _q, filename) => `new URL("${cdnBase}${filename}")`);
      if (replaced === code) return null;
      return { code: replaced, map: null };
    },
  };
}

function runtimeAssetsManifest(): Plugin {
  let outDir = "dist";

  return {
    name: "runtime-assets-manifest",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle() {
      const assetsDir = path.resolve(outDir, "assets");
      const archiveWasm: { url: string; sizeBytes: number }[] = [];
      const imageEditorWasm: { url: string; sizeBytes: number }[] = [];
      const sqliteWasm: { url: string; sizeBytes: number }[] = [];
      const docxEngine: { url: string; sizeBytes: number }[] = [];

      if (fs.existsSync(assetsDir)) {
        for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith(".wasm")) {
            const fullPath = path.join(assetsDir, entry.name);
            const sizeBytes = fs.statSync(fullPath).size;
            const item = { url: `/assets/${entry.name}`, sizeBytes };
            if (entry.name.startsWith("7zz-")) {
              archiveWasm.push(item);
            } else if (entry.name.startsWith("sqlite3")) {
              sqliteWasm.push(item);
            } else {
              imageEditorWasm.push(item);
            }
          }
        }

        const docxRoot = path.join(assetsDir, "docx-engine");
        if (fs.existsSync(docxRoot)) {
          const walkDocx = (dir: string) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              const fullPath = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                walkDocx(fullPath);
              } else if (entry.isFile() && entry.name.endsWith(".js")) {
                const rel = path.relative(path.resolve(outDir), fullPath).split(path.sep).join("/");
                docxEngine.push({ url: `/${rel}`, sizeBytes: fs.statSync(fullPath).size });
              }
            }
          };
          walkDocx(docxRoot);
        }
      }

      archiveWasm.sort((a, b) => a.url.localeCompare(b.url));
      imageEditorWasm.sort((a, b) => a.url.localeCompare(b.url));
      sqliteWasm.sort((a, b) => a.url.localeCompare(b.url));
      docxEngine.sort((a, b) => a.url.localeCompare(b.url));

      fs.writeFileSync(
        path.resolve(outDir, "runtime-assets.json"),
        JSON.stringify({ archiveWasm, imageEditorWasm, sqliteWasm, docxEngine }, null, 2),
      );
    },
  };
}

/**
 * Serve `svgedit`'s pre-built static editor distribution at `/assets/svgedit/`
 * in dev mode and copy it (excluding sourcemaps, tests, and unused IIFE bundles)
 * into `dist/assets/svgedit/` on build, alongside our custom `host.html` bridge.
 */
function serveAndCopySvgEdit(): Plugin {
  const urlPrefix = "/assets/svgedit/";
  const relDir = "assets/svgedit";
  const srcDist = path.resolve("node_modules/svgedit/dist/editor");
  const hostHtmlPath = path.resolve("src/tools/svg-editor/host.html");
  let outDir = "dist";

  const mimeTypes: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".json": "application/json; charset=utf-8",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  };

  function shouldCopyEntry(srcPath: string): boolean {
    const rel = path.relative(srcDist, srcPath).split(path.sep).join("/");
    if (!rel) return true;
    if (rel === "tests" || rel.startsWith("tests/")) return false;
    if (rel.endsWith(".map")) return false;
    if (rel === "iife-Editor.js" || rel === "iife-index.html" || rel === "xdomain-index.html") return false;
    return true;
  }

  return {
    name: "serve-and-copy-svgedit",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || "";
        const pathname = rawUrl.split("?")[0];
        if (!pathname.startsWith(urlPrefix)) {
          next();
          return;
        }
        const relPath = decodeURIComponent(pathname.slice(urlPrefix.length));
        const filePath = relPath === "host.html"
          ? hostHtmlPath
          : path.resolve(srcDist, relPath);

        // Guard against path traversal
        if (relPath !== "host.html" && !filePath.startsWith(srcDist + path.sep) && filePath !== srcDist) {
          res.statusCode = 403;
          res.end("Forbidden");
          return;
        }

        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          next();
          return;
        }

        const ext = path.extname(filePath).toLowerCase();
        res.setHeader("Content-Type", mimeTypes[ext] || "application/octet-stream");
        fs.createReadStream(filePath).pipe(res);
      });
    },
    writeBundle() {
      const targetDir = path.resolve(outDir, relDir);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.cpSync(srcDist, targetDir, {
        recursive: true,
        filter: shouldCopyEntry,
      });
      fs.copyFileSync(hostHtmlPath, path.join(targetDir, "host.html"));
    },
  };
}

/**
 * Serve `@libmedia/avplayer`'s pre-built self-contained ESM bundle + webpack chunks
 * at `/assets/avplayer/<version>/` in dev mode and externalize + copy it on build.
 * Also enables `preserveDrawingBuffer: true` on WebGL contexts inside `avplayer.js`
 * so original-resolution snapshots via `canvas.toDataURL()` / `toBlob()` never capture
 * a cleared WebGL backbuffer.
 */
function serveAndExternalizeAvPlayer(): Plugin {
  const version = readPkgVersion("@libmedia/avplayer");
  const relDir = `assets/avplayer/${version}`;
  const urlPrefix = `/${relDir}/`;
  const publicUrl = `${urlPrefix}avplayer.js`;
  const srcDist = path.resolve("node_modules/@libmedia/avplayer/dist/esm");
  let outDir = "dist";

  function patchAvPlayerMain(code: string): string {
    return code.replaceAll(
      "preserveDrawingBuffer:this.options.preserveDrawingBuffer",
      "preserveDrawingBuffer:!0",
    );
  }

  return {
    name: "serve-and-externalize-avplayer",
    enforce: "pre",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    resolveId(id) {
      if (id === "@libmedia/avplayer") {
        return { id: publicUrl, external: true };
      }
      return null;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || "";
        const pathname = rawUrl.split("?")[0];
        if (!pathname.startsWith(urlPrefix)) {
          next();
          return;
        }
        const relPath = decodeURIComponent(pathname.slice(urlPrefix.length));
        const filePath = path.resolve(srcDist, relPath);
        if (!filePath.startsWith(srcDist + path.sep) && filePath !== srcDist) {
          res.statusCode = 403;
          res.end("Forbidden");
          return;
        }
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          next();
          return;
        }
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        if (relPath === "avplayer.js") {
          const raw = fs.readFileSync(filePath, "utf8");
          res.end(patchAvPlayerMain(raw));
        } else {
          fs.createReadStream(filePath).pipe(res);
        }
      });
    },
    writeBundle() {
      const targetDir = path.resolve(outDir, relDir);
      fs.mkdirSync(targetDir, { recursive: true });
      for (const entry of fs.readdirSync(srcDist, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.endsWith(".map")) continue;
        const srcFile = path.join(srcDist, entry.name);
        const destFile = path.join(targetDir, entry.name);
        if (entry.name === "avplayer.js") {
          const raw = fs.readFileSync(srcFile, "utf8");
          fs.writeFileSync(destFile, patchAvPlayerMain(raw));
        } else {
          fs.copyFileSync(srcFile, destFile);
        }
      }
    },
  };
}

/**
 * Serve MLightCAD's Web Worker scripts and LibreDWG WASM binary at `/assets/cad/`
 * in dev mode and copy them into `dist/assets/cad/` on build.
 */
function serveAndCopyCadAssets(): Plugin {
  const urlPrefix = "/assets/cad/";
  const relDir = "assets/cad";
  const files: Record<string, { src: string; contentType: string }> = {
    "libredwg-parser-worker.js": {
      src: path.resolve("node_modules/@mlightcad/libredwg-converter/dist/libredwg-parser-worker.js"),
      contentType: "application/javascript; charset=utf-8",
    },
    "libredwg-web.wasm": {
      src: path.resolve("node_modules/@mlightcad/libredwg-converter/dist/libredwg-web.wasm"),
      contentType: "application/wasm",
    },
    "mtext-renderer-worker.js": {
      src: path.resolve("node_modules/@mlightcad/cad-simple-viewer/dist/mtext-renderer-worker.js"),
      contentType: "application/javascript; charset=utf-8",
    },
  };
  let outDir = "dist";

  return {
    name: "serve-and-copy-cad-assets",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || "";
        const pathname = rawUrl.split("?")[0];
        if (!pathname.startsWith(urlPrefix)) {
          next();
          return;
        }
        const relPath = decodeURIComponent(pathname.slice(urlPrefix.length));
        const entry = files[relPath];
        if (!entry || !fs.existsSync(entry.src)) {
          next();
          return;
        }
        res.setHeader("Content-Type", entry.contentType);
        fs.createReadStream(entry.src).pipe(res);
      });
    },
    writeBundle() {
      const targetDir = path.resolve(outDir, relDir);
      fs.mkdirSync(targetDir, { recursive: true });
      for (const [name, entry] of Object.entries(files)) {
        if (fs.existsSync(entry.src)) {
          fs.copyFileSync(entry.src, path.join(targetDir, name));
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [
    externalizeDocxEngine(),
    externalizeMermaid(),
    externalizePrebuiltVendors(),
    externalizeOrtWasmAsset(),
    serveAndCopySvgEdit(),
    serveAndExternalizeAvPlayer(),
    serveAndCopyCadAssets(),
    runtimeAssetsManifest(),
    svelte(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "pwa-icon.svg"],
      manifest: {
        name: "PWAUtil - Local-First Online Toolbox",
        short_name: "PWAUtil",
        description: "Fast, privacy-first, 100% browser-side utility toolbox with full offline PWA support.",
        theme_color: "#2563eb",
        background_color: "#0f172a",
        display: "standalone",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "pwa-icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        // Precache ALL generated JS chunks (including lazy-loaded tools), CSS, HTML, and static assets
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2,json}"],
        globIgnores: ["**/docx-engine/**", "**/mermaid/**", "**/avplayer/**", "**/cad/**"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/assets\/svgedit\//],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/docx-engine\/.*\.js$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "docx-engine",
              expiration: {
                maxEntries: 8,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
            },
          },
          {
            urlPattern: /\/assets\/mermaid\/.*\.mjs$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "mermaid-engine",
              expiration: {
                maxEntries: 160,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
            },
          },
          {
            urlPattern: /\/assets\/avplayer\/.*\.js$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "avplayer-engine",
              expiration: {
                maxEntries: 64,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
            },
          },
          {
            urlPattern: /\/assets\/cad\/.*\.(?:js|wasm)$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "cad-engine",
              expiration: {
                maxEntries: 16,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
            },
          },
          {
            urlPattern: /\.wasm$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "wasm-codecs",
              expiration: {
                maxEntries: 64,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  worker: {
    format: "es",
    plugins: () => [externalizeOrtWasmAsset()],
  },
  optimizeDeps: {
    include: [
      "buffer",
      "chardet",
      "iconv-lite",
      "@cornerstonejs/codec-openjpeg/wasmjs",
      "@jimp/utils",
      "zod",
      "wasm-feature-detect",
    ],
    exclude: [
      "7z-wasm",
      "@ffmpeg/ffmpeg",
      "@ffmpeg/util",
      "@jimp/wasm-webp",
      "@jimp/wasm-avif",
      "@jimp/wasm-jxl",
      "@jimp/wasm-svg",
      "@jimp/wasm-jpeg2000",
      "@jsquash/webp",
      "@jsquash/avif",
      "@jsquash/jxl",
      "@resvg/resvg-wasm",
      "onnxruntime-web",
      "ppu-paddle-ocr",
      "@huggingface/transformers",
      "@sqlite.org/sqlite-wasm",
      "@libmedia/avplayer",
    ],
  },
  build: {
    target: "es2022",
    cssCodeSplit: true,
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/svelte")) {
            return "vendor-svelte";
          }
        },
      },
    },
  },
});

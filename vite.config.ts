import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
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
        globIgnores: ["**/docx-engine*.js"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/docx-engine.*\.js$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "docx-engine",
              expiration: {
                maxEntries: 4,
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
                maxEntries: 32,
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
  },
  optimizeDeps: {
    include: [
      "buffer",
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
    ],
  },
  build: {
    target: "es2022",
    cssCodeSplit: true,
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

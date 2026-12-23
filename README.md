# PWAUtil

- [PWAUtil](#pwautil)
  - [Features](#features)
  - [Included Tools](#included-tools)
    - [Format \& Data (10)](#format--data-10)
    - [Encoding \& Crypto (4)](#encoding--crypto-4)
    - [Text \& Dev (9)](#text--dev-9)
    - [Generators \& Time (8)](#generators--time-8)
    - [Image \& Media (9)](#image--media-9)
  - [Tech Stack](#tech-stack)
  - [Development](#development)
  - [Project Structure](#project-structure)

**Local-First Offline Utility Toolbox** — A fast, privacy-first, 100% browser-side developer & utility toolbox built with Svelte 5, TypeScript, and Vite, with full offline Progressive Web App (PWA) support.

All processing happens locally in your browser. Zero data is ever sent to any server.

Try it at https://pwautil.sagan.me/ .

## Features

- **100% Client-Side & Privacy-First**: Every tool runs entirely in the browser using native Web APIs (Web Crypto API, HTML5 Canvas, OPFS, File System Access API, `getDisplayMedia`, MediaRecorder, Browser Translator/LanguageDetector APIs) and local JS/WASM libraries.
- **Full Offline PWA Support**: Powered by `vite-plugin-pwa` and Workbox, precaching lazy-loaded tool chunks and static assets for seamless offline use and desktop/mobile installation.
- **On-Demand Lazy Loading & Runtime Cache Management**: Each tool module is code-split and loaded only when opened. Heavy WASM/model/dictionary assets (e.g., `ffmpeg.wasm`, PaddleOCR models, IME/Kuromoji dictionaries, Jimp WASM codecs, `7z-wasm`, SuperDoc) are downloaded on demand and managed in the **Data Management** (`/data`) view.
- **URL Parameter Sync**: Tool options and inputs sync with URL query parameters so you can bookmark or share configured tool links.
- **Local History, Favorites & Document Auto-Save**: Automatically stores up to 300 recent tool runs locally in IndexedDB (with `localStorage` fallback), lets you star favorite tools, and persists documents/recordings in IndexedDB and OPFS.
- **Command Search**: Quickly jump to any tool by name, description, or keyword (`⌘K` / `Ctrl+K`).
- **Bilingual & Theme-Aware**: Supports English and Simplified Chinese (`zh-CN`) with automatic browser locale detection, plus System / Light / Dark themes.

## Included Tools

40 built-in tools organized into 5 categories:

### Format & Data (10)

- **Data Format Converter & Validator** (`json-formatter`) — Auto-detect, convert, beautify, minify, and validate **JSON, YAML, TOML, XML, and CSV** with a tree/structure viewer and file drag-and-drop.
- **JSON Schema Generator** (`json-schema`) — Infer and generate JSON Schema from JSON data (Draft 2020-12 / 2019-09 / 07 / 04, format detection & array merging).
- **Archive & Unarchive** (`archive-tools`) — Create or extract 7z, ZIP, RAR, TAR.GZ, XZ, and more via `7z-wasm` with a Bandizip-style tree explorer and file preview.
- **Excel Spreadsheet** (`excel`) — Lightweight local spreadsheet with formulas, local auto-save, blank sheet creation, and `.xlsx` / `.csv` import/export.
- **Word Document** (`word`) — Local Word document editor powered by SuperDoc with local auto-save, creation, editing, review (track changes/comments), and native `.docx` export.
- **PowerPoint Presentation** (`powerpoint`) — Local PowerPoint (`.pptx`) editor and presenter powered by PPTXjs with slide editing, fullscreen slideshow, `.pptx`/`.odp` export, and local file handle persistence.
- **Document Reader** (`document-reader`) — E-book style local document reader for EPUB, PDF, DOCX, TXT, and Markdown with mobile touch gestures, themes, TOC, bookmarks, and progress sync.
- **Markdown** (`markdown`) — Local Markdown editor and live preview (`markdown-it` with VS Code parity), Mermaid & KaTeX math rendering, TOC generator, visual table editor, Prettier formatting, and local auto-save.
- **SQLite** (`sqlite`) — Local database manager powered by SQLite WASM & OPFS: browse tables/views/indexes/triggers, inspect schemas and data, edit rows inline, run multi-statement SQL, import CSV, and export `.db` files.
- **Hex Editor** (`hex-editor`) — VS Code-style in-memory binary hex editor with virtual scrolling for large files, overwrite/insert/delete editing, data inspector, and streaming find & replace.

### Encoding & Crypto (4)

- **Base64 & Binary-to-Text Codec** (`base64`) — Encode and decode Base64 (Standard / URL-Safe / MIME), Base32 (RFC 4648 / Base32hex / Crockford / z-base-32), Base16 (Hex), Base2 (Binary), Base36, Base45 (RFC 9285), Base58 (Bitcoin / Flickr / Ripple), Base62, Base85 (Adobe Ascii85 / Z85 / RFC 1924 / btoa), basE91, Base122 (UTF-8), UUencode, XXencode, and Quoted-Printable, with UTF-8/Hex byte modes, all-scheme comparison, and file encoding / Data URL export.
- **URL Codec & Parser** (`url-codec`) — Encode/decode full URIs or components and inspect parsed protocol, host, path, and query parameters.
- **Hash & HMAC Generator** (`hash-generator`) — Compute CRC32, MD5, SHA-1, SHA-256, SHA-384, SHA-512 digests and HMAC signatures.
- **Cryptography** (`cryptography`) — AES / ChaCha20 encryption & decryption, RSA & Ed25519 keygen/sign/verify, TOTP generator, Password Hash compute/verify (Argon2, bcrypt, yescrypt, scrypt, PBKDF2), and JWT encode/decode/verify.

### Text & Dev (9)

- **Text Editor** (`text-editor`) — Notepad++-style in-memory text and code editor with automatic encoding detection & conversion (UTF-8 / BOM / GBK / GB18030 / Big5 / Shift_JIS, etc.), LF/CRLF handling, File System Access API in-place save, `highlight.js` syntax highlighting, and Prettier formatting.
- **Regex Tester** (`regex-tester`) — Real-time match highlighting, capture group inspection, replacement preview, and common presets.
- **Text Diff Checker** (`text-diff`) — Line-by-line text comparison with added/removed highlights and optional whitespace ignoring.
- **Text Stats & Converter** (`text-case`) — Character, word, CJK, line, UTF-8 byte, and estimated token counts, case conversions (`camelCase`, `snake_case`, `kebab-case`, etc.), Chinese Pinyin & Simplified/Traditional conversion, JSON literal & encoding helpers, and line utilities.
- **Text Translator** (`translate`) — 100% local offline text translation and language detection via browser `Translator` & `LanguageDetector` APIs, with TTS playback.
- **Text Input** (`text-input`) — OS-independent browser text input featuring pure-JS Chinese/Japanese IME, touch virtual keyboard, handwriting input, voice input, and special characters.
- **Japanese Text Analyzer** (`japanese-analyzer`) — Local Japanese text analysis via Kuroshiro & Kuromoji: Hiragana/Katakana/Romaji conversion, Furigana & Okurigana ruby annotation, and morphological POS analysis.
- **IP / CIDR Calculator** (`ip-cidr`) — Inspect IPv4 / IPv6 subnets, netmasks, highlighted binary bits, CIDR overlap, and subnet splitting.
- **Network Packet Analyzer** (`packet-analyzer`) — Wireshark-like browser-side visual analyzer for `.pcap` and `.pcapng` captures with protocol tree, packet bytes, stream following, and statistics.

### Generators & Time (8)

- **Date & Time** (`timestamp`) — Multi-calendar (Chinese Lunar, 24 Solar Terms, CN/JP/US/EU holidays, Japanese Era, Islamic & Hebrew calendars), Local & World Clock with interactive timezone converter, Stopwatch/Countdown/Pomodoro timer, universal timestamp & multi-format date parser/batch converter, and Date Calculator.
- **Password, Key & UUID Generator** (`uuid-password`) — Cryptographically secure password generator with entropy estimation, Base64/Hex secret keys, and bulk UUID v4 generation.
- **Random Data Generator** (`random-data`) — Generate non-cryptographic MAC addresses, IPv6 (LLA/ULA), Bitwarden-style usernames, private IPv4, ports, and hostnames.
- **Color Converter & Contrast** (`color-converter`) — Convert between HEX, RGB, and HSL, check WCAG contrast ratios, and generate color shades.
- **Unit Converter** (`unit-converter`) — Real-time bidirectional conversion across 16 categories (length, area, volume, temperature, mass, speed, time, data, pressure, energy, etc.).
- **Calculator** (`calculator`) — Calculator with number & expression modes, operator pad, reactive variables, and URL state sync.
- **Financial Calculator** (`financial-calculator`) — Loan amortization (equal payment / principal / interest-only), PV & NPV conversion, IRR / XIRR / nominal-to-effective yield, and compound SIP calculator.
- **HTTP Request Builder** (`http-builder`) — Visually edit HTTP request parameters and generate cross-platform single-line cURL, PowerShell, and `fetch` snippets (sends no requests).

### Image & Media (9)

- **Image Compressor & Converter** (`image-tools`) — Local Canvas-based image compression, cropping, resizing, rotation/flipping, format conversion, and before/after comparison.
- **Image Editor** (`image-editor`) — Full-featured pure-JS image editor powered by Jimp & WASM codecs (WebP, AVIF, JXL, JP2, SVG) with multi-layer compositing, blend modes, brushes, color grading, and filters.
- **SVG Editor** (`svg-editor`) — Integrated `svgedit` vector graphics editor with paths, shapes, layers, text, source editing, and automatic local saving.
- **Whiteboard** (`whiteboard`) — Hand-drawn virtual whiteboard powered by `roughjs` and `perfect-freehand`, supporting mouse/keyboard/touch gestures, auto-save with history, and PNG/SVG export & copy.
- **Mermaid** (`mermaid`) — Visual Mermaid diagram editor with live preview, pan/zoom, JSON config, hand-drawn mode, SVG/PNG/Markdown export, `beautiful-mermaid` themes & ASCII/Unicode output, and auto-save.
- **Media Processor** (`media-tools`) — Local video/audio format conversion, audio extraction, range trimming, and segment splitting powered by `ffmpeg.wasm` with on-demand WASM download and browser caching.
- **Audio Recorder** (`audio-recorder`) — Browser audio recorder with live waveform, pause/resume, automatic OPFS storage, history playback, and export.
- **Screenshot** (`screenshot`) — Capture screen, window, or browser tab screenshots via `getDisplayMedia` with countdown delay, exact-dimension cropping, clipboard copy, and export.
- **QR Code Generator & Scanner** (`qr-code`) — Generate customizable QR codes (PNG / SVG) and scan QR codes from uploaded/pasted images or a live camera feed.
- **OCR Text Recognition** (`ocr`) — Local image OCR powered by PaddleOCR WASM (`ppu-paddle-ocr` + `onnxruntime-web`) with on-demand multilingual model download and offline caching.

## Tech Stack

- **Framework**: [Svelte 5](https://svelte.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **Build Tool & PWA**: [Vite 6](https://vite.dev/) + [`vite-plugin-pwa`](https://vite-pwa-org.netlify.app/) (Workbox)
- **Hosting**: Cloudflare Workers Static Assets (`wrangler.jsonc`)
- **Key Libraries**:
  - **Documents & Data**: `superdoc`, `jspreadsheet-ce`, `xlsx`, `tabularjs`, `@meshesha/pptxjs`, `pdfjs-dist`, `epubjs`, `mammoth`, `markdown-it`, `prettier`, `@sqlite.org/sqlite-wasm`, `7z-wasm`
  - **Text & Analysis**: `highlight.js`, `chardet`, `iconv-lite`, `opencc-js`, `pinyin-pro`, `kuroshiro`, `kuroshiro-analyzer-kuromoji`
  - **Crypto & Security**: `hash-wasm`, `yescrypt-wasm`
  - **Media, Graphics & OCR**: `jimp` (+ `@jimp/wasm-*`), `svgedit`, `mermaid`, `beautiful-mermaid`, `@ffmpeg/ffmpeg`, `qrcode`, `jsqr`, `ppu-paddle-ocr`, `onnxruntime-web`

## Development

Requires Node.js (v18+ recommended) and npm

```sh
# Install dependencies
npm install

# Start the development server (accessible on your local network via `--host 0.0.0.0`):
npm run dev

# Run Svelte & TypeScript checks:
npm run check

# Build the static bundle and Service Worker into `dist/`
npm run build

# Preview the production build locally (recommended for testing PWA / offline behavior)
npm run preview
```

## Project Structure

```text
├── index.html
├── public/                 # Favicon, PWA SVG icons, and bundled fonts
├── src/
│   ├── App.svelte          # Main shell layout & keyboard shortcuts
│   ├── main.ts             # App entry point
│   ├── app.css             # Global styles and theme variables
│   ├── lib/
│   │   ├── components/     # Shared UI components (Header, Sidebar, HistoryDrawer, etc.)
│   │   ├── formats/        # Parsers & converters for JSON, YAML, TOML, XML, CSV
│   │   ├── i18n/           # English & Simplified Chinese translations
│   │   ├── pwa/            # Service Worker registration & install prompt store
│   │   ├── router/         # Client-side router & URL query parameter sync
│   │   ├── storage/        # IndexedDB history/documents, favorites, and runtime cache manager
│   │   ├── theme/          # System / Light / Dark theme store
│   │   ├── tools/          # Tool & category registry with lazy loaders
│   │   └── utils/          # Shared utility helpers (clipboard, etc.)
│   ├── tools/              # Individual tool implementations (40 tools)
│   └── views/              # Home, Category, Tool, History, and DataManagement views
├── LICENSE
├── package.json
├── svelte.config.js
├── tsconfig.json
├── vite.config.ts          # Vite, vendor externalization & VitePWA / Workbox configuration
└── wrangler.jsonc          # Cloudflare Workers Static Assets configuration
```

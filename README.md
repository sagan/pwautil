# PWAUtil

- [PWAUtil](#pwautil)
  - [Features](#features)
  - [Included Tools](#included-tools)
    - [Format \& Data](#format--data)
    - [Encoding \& Crypto](#encoding--crypto)
    - [Text \& Dev](#text--dev)
    - [Generators \& Time](#generators--time)
    - [Image \& Media](#image--media)
  - [Tech Stack](#tech-stack)
  - [Getting Started](#getting-started)
    - [Prerequisites](#prerequisites)
    - [Installation](#installation)
    - [Development](#development)
    - [Type Checking](#type-checking)
    - [Production Build \& Preview](#production-build--preview)
  - [Project Structure](#project-structure)

**Local-First Offline Utility Toolbox** — A fast, privacy-first, 100% browser-side developer & utility toolbox built with Svelte 5, TypeScript, and Vite, with full offline Progressive Web App (PWA) support.

All processing happens locally in your browser. Zero data is ever sent to any server.

Try it at https://pwautil.sagan.me/ .

## Features

- **100% Client-Side & Privacy-First**: Every tool runs entirely in the browser using native Web APIs (Web Crypto API, HTML5 Canvas, etc.) and local libraries.
- **Full Offline PWA Support**: Powered by `vite-plugin-pwa` and Workbox, precaching all lazy-loaded tool chunks and static assets for seamless offline use and desktop/mobile installation.
- **On-Demand Lazy Loading**: Each tool module is code-split and loaded only when opened.
- **URL Parameter Sync**: Tool options and inputs sync with URL query parameters so you can bookmark or share configured tool links.
- **Local History & Favorites**: Automatically stores up to 300 recent tool runs locally in IndexedDB (with `localStorage` fallback) and lets you star favorite tools.
- **Command Search**: Quickly jump to any tool by name, description, or keyword (`⌘K` / `Ctrl+K`).
- **Bilingual & Theme-Aware**: Supports English and Simplified Chinese (`zh-CN`) with automatic browser locale detection, plus System / Light / Dark themes.

## Included Tools

### Format & Data

- **Data Format Converter & Validator** (`json-formatter`) — Auto-detect, convert, beautify, minify, and validate **JSON, YAML, TOML, XML, and CSV** with a tree/structure viewer and file drag-and-drop.

### Encoding & Crypto

- **Base64 Encoder / Decoder** (`base64`) — UTF-8 safe Base64 and URL-Safe Base64 conversion, plus file-to-Data-URL encoding.
- **URL Codec & Parser** (`url-codec`) — Encode/decode full URIs or components and inspect parsed protocol, host, path, and query parameters.
- **JWT Decoder** (`jwt-decoder`) — Decode JWT headers and payloads locally with automatic expiration (`exp`, `nbf`, `iat`) status checks.
- **Hash & HMAC Generator** (`hash-generator`) — Compute SHA-1, SHA-256, SHA-384, SHA-512, and HMAC digests via the Web Crypto API.

### Text & Dev

- **Regex Tester** (`regex-tester`) — Real-time match highlighting, capture group inspection, replacement preview, and common presets.
- **Text Diff Checker** (`text-diff`) — Line-by-line text comparison with added/removed highlights and optional whitespace ignoring.
- **Text Stats & Case Converter** (`text-case`) — Character, word, CJK, line, UTF-8 byte, and estimated token counts, case conversions (`camelCase`, `snake_case`, `kebab-case`, etc.), and line utilities (dedupe, sort, trim).

### Generators & Time

- **Timestamp Converter** (`timestamp`) — Convert between Unix timestamps (seconds/milliseconds) and Local, UTC, ISO 8601, and relative times.
- **Password, Key & UUID Generator** (`uuid-password`) — Cryptographically secure password generator with entropy estimation, Base64/Hex secret keys, and bulk UUID v4 generation.
- **Color Converter & Contrast** (`color-converter`) — Convert between HEX, RGB, and HSL, check WCAG contrast ratios, and generate color shades.

### Image & Media

- **Image Compressor & Converter** (`image-tools`) — Local Canvas-based image compression, cropping, resizing, rotation/flipping, format conversion, and before/after comparison.
- **Media Processor** (`media-tools`) — Local video/audio format conversion, audio extraction, range trimming, and segment splitting powered by `ffmpeg.wasm` with on-demand WASM download and browser caching.
- **QR Code Generator & Scanner** (`qr-code`) — Generate customizable QR codes (PNG / SVG) and scan QR codes from uploaded/pasted images or a live camera feed.

## Tech Stack

- **Framework**: [Svelte 5](https://svelte.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **Build Tool**: [Vite](https://vite.dev/) + [`vite-plugin-pwa`](https://vite-pwa-org.netlify.app/)
- **Libraries**: [`qrcode`](https://github.com/soldair/node-qrcode), [`jsqr`](https://github.com/cozmo/jsQR)

## Getting Started

### Prerequisites

- Node.js (v18+ recommended) and npm

### Installation

```bash
npm install
```

### Development

Start the development server (accessible on your local network via `--host 0.0.0.0`):

```bash
npm run dev
```

### Type Checking

Run Svelte & TypeScript checks:

```bash
npm run check
```

### Production Build & Preview

Build the static bundle and Service Worker into `dist/`:

```bash
npm run build
```

Preview the production build locally (recommended for testing PWA / offline behavior):

```bash
npm run preview
```

## Project Structure

```text
├── index.html
├── public/                 # Favicon and PWA SVG icons
├── src/
│   ├── App.svelte          # Main shell layout & keyboard shortcuts
│   ├── main.ts             # App entry point
│   ├── lib/
│   │   ├── components/     # Shared UI components (Header, Sidebar, HistoryDrawer, etc.)
│   │   ├── formats/        # Parsers & converters for JSON, YAML, TOML, XML, CSV
│   │   ├── i18n/           # English & Simplified Chinese translations
│   │   ├── pwa/            # Service Worker registration & install prompt store
│   │   ├── router/         # Client-side router & URL query parameter sync
│   │   ├── storage/        # IndexedDB history & localStorage favorites store
│   │   ├── theme/          # System / Light / Dark theme store
│   │   └── tools/          # Tool & category registry with lazy loaders
│   ├── tools/              # Individual tool implementations (13 tools)
│   └── views/              # Home, Category, Tool, and History views
├── package.json
├── svelte.config.js
├── tsconfig.json
└── vite.config.ts          # Vite & VitePWA / Workbox configuration
```

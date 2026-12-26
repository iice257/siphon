# Contributing to Siphon

Contributions are very welcome — whether it is a bug fix, a new platform resolver, macOS/Linux packaging, an FFmpeg preset, or a test case.

## Quick Setup

```bash
git clone https://github.com/iice257/siphon.git
cd siphon
npm install
npm run prepare:bins   # Downloads standalone yt-dlp, ffmpeg, and ffprobe into resources/bin/
npm run dev:electron   # Runs Vite + Electron desktop app with live reload
```

Run the checks before opening a PR:

```bash
npm run typecheck
npm test
npm run build:electron
```

## Project Layout

```text
shared/                # Platform-agnostic types, URL parsing, timestamp helpers, presets
electron/main/         # Single main-process engine (store, 3-tier extractor, musicResolver,
                       # downloader, sniffer, bridgeServer, binaries)
electron/preload/      # Typed contextBridge IPC API
src/                   # React + Tailwind + Framer Motion UI (Full Workspace, Mini Drop-Box, Web Companion)
tests/                 # Vitest integration tests (3-tier extraction, FFmpeg modes, bridge, Spotify)
scripts/               # Binary prep, icon generation, signing, launcher & visual QA scripts
```

## Areas Where Contributions Help Most

- **macOS & Linux Support** — Tray icons, global hotkey defaults, packaging configs (`electron-builder.yml`), and binary fetch scripts for macOS (`arm64`/`x64`) and Linux (`AppImage`/`.deb`).
- **Music & Platform Resolvers** — Expanding `electron/main/musicResolver.ts` and `electron/main/extractor.ts` for more edge-case hosts, playlists, chapters, and subtitle languages.
- **Browser Extension Bridge** — Lightweight Chromium/Firefox extension that sends the active tab URL or authenticated cookies straight to Siphon's local bridge (`127.0.0.1:47821`).
- **Release & Signing Automation** — GitHub Actions release builds and public code-signing / notarization workflows.
- **Tests & Edge Cases** — Adding regression fixtures in `tests/` for tricky embeds, playlists, HLS streams, or FFmpeg flags.

## Guidelines

- Keep PRs focused and include a short note on how you verified the change (`npm test`, manual test, or screenshot for UI changes).
- Never commit bundled `.exe` binaries (`resources/bin/`), certificates (`certs/`, `*.pfx`, `*.p12`), or personal cookies.
- Respect existing formatting and TypeScript strictness (`npm run typecheck` must pass cleanly).

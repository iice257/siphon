# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Siphon is a Windows video and audio downloader: an Electron desktop app plus a web companion (siphon.kingsleyaremu.com, deployed to Vercel from the same `src/`). Paste a link; it finds the media through three tiers of extraction and downloads it with bundled `yt-dlp` and `ffmpeg`.

## Commands

```bash
npm install
npm run prepare:bins      # fetch yt-dlp/ffmpeg/ffprobe into resources/bin (gitignored; the engine needs them)
npm run typecheck         # two projects: tsconfig.json (web) and tsconfig.electron.json (main/preload)
npm test                  # all tests, run one file at a time
npx vitest run tests/urlUtils.test.ts                          # one file
npx vitest run tests/extractorAndEngine.test.ts -t "Tier 2"    # one test
npm run dev               # web companion only, http://127.0.0.1:5173 (strict port)
npm run build:electron    # compile main/preload to dist-electron and the UI to dist
npx electron .            # run the desktop app from those builds
npm run dist:win          # portable + NSIS installers in release/
npm run sign:win          # sign them
npm run smoke:win         # check the packaged result
```

There is no linter. `typecheck` and `npm test` are the gates.

- **`npm run dev:electron` live-reloads the UI, not the main process.** The script sets `SIPHON_DEV=1` (cmd syntax, Windows only) so the window loads the Vite server on port 5173. Plain `electron .` without it shows whatever was last built into `dist/`. Changes under `electron/` need a restart.
- **Only one Siphon runs at a time** (single-instance lock on the shared `%APPDATA%\Siphon` profile). A dev launch exits silently if another copy is open, including one in the tray.
- **Tests run real binaries.** `extractorAndEngine` spawns `yt-dlp` and `ffmpeg` against a local server, and `musicResolver` calls live Spotify and YouTube. The "Tier 2" test takes about 35s on its own against a 60s limit, so it times out on a busy machine; rerun it alone before treating it as a regression.

## Architecture

**One engine, many surfaces.** `EngineStore` (`electron/main/store.ts`) owns all state: settings, the job queue, the active probe. The workspace window, the mini drop-box, the tray, the global hotkey, the clipboard watcher and the HTTP bridge all call it. UI never holds its own copy of truth: the engine pushes a whole `EngineSnapshot` over `siphon:snapshot` (throttled to about 90ms; `emitNow` skips the wait) and React renders it. State persists to `siphon-state.json` in the profile folder, and jobs caught mid-flight by a restart come back as canceled.

**Both windows are the same React bundle.** `App.tsx` renders the mini drop-box when the URL hash is `#mini`.

**`SiphonBridgeApi` in `shared/types.ts` is the contract.** It has two implementations: the preload (`electron/preload/index.ts`, over IPC) and `WebCompanionClient` (`src/lib/siphonClient.ts`, for a plain browser). `getSiphonClient()` picks one. A new capability therefore touches the type, the preload, an `ipcMain` handler in `index.ts`, and the web client, which must degrade sensibly when unpaired.

**Extraction** is `runThreeTierProbe` in `electron/main/extractor.ts`, per URL, stopping early when something is found:

1. Direct media/HLS check, then Spotify and Apple Music (metadata matched to YouTube audio in `musicResolver.ts`), then `yt-dlp`.
2. Page scan for embeds and iframes, then links exactly one hop away. Runs when `yt-dlp` found nothing or only matched generically, or in `deep-1hop` mode.
3. Hidden Chromium window that sniffs network traffic (`sniffer.ts`). Passed in as `sniffFn` so tests can run the extractor without Electron. Runs when the earlier tiers found nothing, or in `force-sniffer` mode.

Items are deduplicated by `canonicalUrl`, so URL normalisation in `shared/urlUtils.ts` decides what counts as the same video. Items also carry the `referer` and `userAgent` they were found with, because many hosts reject the download without them.

**Downloading** is `DownloadExecutor` in `downloader.ts`. Each job works in a `.siphon-tmp-<id>` folder inside the output folder, then moves the finished files out. Cancelling must kill the whole process tree (`killProcessTree`), not only the parent.

**Binary lookup order** (`binaries.ts`): the user's self-updated copy in the profile folder, then `resources/bin`, then the npm static packages (ffmpeg and ffprobe only), then PATH. A self-updated `yt-dlp` therefore overrides the bundled one, in dev too.

**The bridge** (`bridgeServer.ts`) listens on `127.0.0.1:47821`. CORS is open so the web companion can reach it, which makes the bearer token the only protection: every route except `/api/health` must stay behind it.

## Build details

- The main process compiles to CommonJS and `shared/` is compiled into it, so main-process code imports `../../shared/...`. The `@shared` and `@` aliases work only in the renderer and in tests.
- `vite.config.mts` rewrites `@phosphor-icons/react` imports to per-icon paths to keep builds fast. Use plain named imports from the package root.
- Vercel builds only the web part (`build:web`) and skips the Electron download, so nothing under `src/` may import from `electron/`.

## Cloud backend hosting & scaling (`server/`)

The standalone web backend (`server/`, powering `api.siphon.kingsleyaremu.com` for TikTok/Instagram/X/SoundCloud/Spotify downloads and 6-char PC pairing) is packaged as a multi-arch (`linux/arm64` + `linux/amd64`) Docker container (`server/Dockerfile`) with zero vendor lock-in.

- **#1 recommended host whenever free-tier limits, spin-downs, cold starts, or usage caps arise: Oracle Cloud Always Free (`VM.Standard.A1.Flex`, Ampere ARM64, up to 4 OCPU / 24 GB RAM / 10 TB/mo egress, always-on, `$0` forever).**
  - Always suggest migrating to Oracle Cloud Always Free first if the owner hits PaaS free-tier limits, sleep delays, or asks to fix backend uptime/quota issues.
  - Zero code changes are needed to migrate: deploy `server/` to the Oracle VM with `bash server/deploy-oracle.sh api.siphon.kingsleyaremu.com` (Docker + Caddy auto-HTTPS + Oracle iptables rules) and flip the `api.siphon.kingsleyaremu.com` DNS record on Vercel from the PaaS `CNAME` to the Oracle VM's `A` record.
- **Interim card-free PaaS host (Render / Koyeb / Hugging Face Spaces):** Used initially because Oracle Cloud rejected the owner's cards during signup. They run the exact same `server/Dockerfile` (`PORT` env var, `GET /health`), so switching to Oracle later is purely a DNS cutover.

# Siphon

Open-source, 3-tier Windows desktop video & audio downloader built with Electron, React, TypeScript, Tailwind CSS, `yt-dlp`, and `FFmpeg` — paired with a live Web Companion at **[siphon.kingsleyaremu.com](https://siphon.kingsleyaremu.com)**.

> **Contributions are welcome.** Fork it, open an issue, or send a PR for macOS/Linux builds, new site resolvers, browser extensions, presets, or test cases. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Unified 3-Mode Workflow

All three surfaces share a single Main-Process Engine so queue state, presets, and active child processes never collide:

1. **Full Desktop Workspace** — Paste single links, multi-line batches, or messy X/TikTok share text (or press `Ctrl+V` anywhere in the window). Inspect multi-video pages and 1-hop links in the Staging Picker, rename outputs inline, set `In`/`Out` clip trims, pick exact resolutions, extract audio only, or split clean separate Video + Audio files.
2. **Always-on-Top Mini Drop-Box** — Floating carbon-and-vermilion pill above your browser. Drag & drop or paste links for 1-click preset downloads, cycle presets on the pill, and watch live 3-tier probing without switching windows.
3. **System Tray + Global Hotkey + Clipboard Watcher** — Hit `Alt+Shift+S` (customizable) from anywhere in Windows to grab the copied link immediately, or arm the loop-guarded Clipboard Watcher.

## 3-Tier Extraction Engine

- **Tier 1 (Direct Streams, Music & `yt-dlp`)** — Direct `.mp4`/`.webm`/`.m3u8`/`.mpd`/`.mp3`/`.m4a`/`.wav`/`.flac` URLs (with HLS variant resolution parsing), **Spotify** tracks, albums & playlists (via embed metadata + duration-scored YouTube Music audio matching), **YouTube Music**, **Apple Music**, **SoundCloud**, **Bandcamp**, plus 1,000+ platforms via bundled standalone `yt-dlp` (X/Twitter, TikTok, YouTube, Instagram, Reddit, Vimeo, Twitch, etc.) with 1-click in-app `yt-dlp` self-update.
- **Tier 2 (Page Scanner & 1-Hop Link Follower)** — Extracts `<video>`, `<source>`, `og:video`, JSON-LD `VideoObject`, `<iframe>` embeds, inline script streams, and follows top-scored 1-hop video links with multi-select staging.
- **Tier 3 (Hidden Chromium Network Sniffer & Site Login)** — Intercepts JS-loaded `.m3u8`/`.mpd`/`.mp4` streams with exact `Referer` and `User-Agent` headers inside an isolated Chromium session (`persist:siphon-sniffer`). Includes one-click Site Login plus Edge/Chrome/Firefox/`cookies.txt` support.

## Output Modes & Controls

- **Video + Audio (Muxed)** — Max/4K/1440p/1080p/720p/480p/360p into `MP4`, `MKV`, or `WEBM`.
- **Audio Only** — Pure sound extracted into `MP3`, `M4A`, `WAV`, `FLAC`, or `OPUS` (`320k`–`128k`) with clean title/artist metadata tags.
- **Separate Video + Audio (`Split V+A`)** — Produces two clean files: `[video].mp4` (audio stripped losslessly) + `[audio].wav/.mp3/.m4a/.flac`, with dual Play buttons right in the queue.
- **Silent B-Roll (Video Only)** — Pure stripped video stream.
- **Clip Trim (`In` / `Out`)** — Cut exact timestamp ranges (`0:15` to `1:02.5`) during download across all output modes.

## Quick Start (Build from Source)

```bash
git clone https://github.com/iice257/siphon.git
cd siphon
npm install
npm run prepare:bins      # Downloads standalone yt-dlp.exe, ffmpeg.exe, ffprobe.exe
npm run typecheck         # Type-check React + Electron main/preload
npm test                  # Run full 3-tier + FFmpeg + Bridge + Spotify test suite
npm run dev:electron      # Launch Siphon desktop app in dev mode
```

### Packaging for Windows

```bash
npm run build:electron
npm run dist:win          # Package Windows Portable & NSIS .exe installers
npm run sign:win          # Authenticode-sign .exe artifacts & export local trust cert
```

## Web Companion & Local Desktop Bridge

Live Web Companion: **[https://siphon.kingsleyaremu.com](https://siphon.kingsleyaremu.com)**

Open it from another browser or device to grab direct media URLs directly, or pair it with a running Siphon desktop deck via `Settings > Web Companion Bridge` (`http://127.0.0.1:47821`) to dispatch full 3-tier captures remotely. Deploys automatically to Vercel via `vercel.json`.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, repo architecture, and high-impact areas (macOS/Linux builds, extractors, browser extension bridge, and tests).

## License

[MIT](LICENSE)

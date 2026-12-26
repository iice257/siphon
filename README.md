# Siphon

Universal, 3-tier Windows desktop video & audio downloader built with Electron, React, TypeScript, Tailwind CSS, `yt-dlp`, and `FFmpeg` — with a matching Vercel-ready Web Companion.

## Unified 3-Mode Workflow (Zero Clashes)

All three surfaces share a single Main-Process Engine so queue state, presets, and active child processes never collide:

1. **Full Desktop Workspace** — Paste single links, multi-line batches, or messy TikTok/X share text. Inspect multi-video pages and 1-hop links in the Staging Picker, pick exact resolutions, extract audio only, or split clean separate Video + Audio files.
2. **Always-on-Top Mini Drop-Box** — Translucent obsidian pill floating above your browser. Drag & drop or paste links for 1-click preset downloads, cycle presets on the pill, and expand the mini-queue without switching windows.
3. **System Tray + Global Hotkey + Smart Clipboard Watcher** — Press `Alt+Shift+S` (customizable) from anywhere in Windows to grab the copied link immediately, or enable the loop-guarded Clipboard Watcher.

## 3-Tier Agnostic Extraction Engine

- **Tier 1 (Direct, Music & `yt-dlp`)** — Direct `.mp4`/`.webm`/`.m3u8`/`.mpd`/`.mp3`/`.m4a`/`.wav`/`.flac` URLs (with HLS variant resolution parsing), dedicated **Spotify** (tracks, albums & playlists via embed metadata + duration-scored YouTube Music audio matching), **YouTube Music**, **Apple Music**, **SoundCloud**, **Bandcamp**, plus 1,000+ platforms via bundled standalone `yt-dlp` (X/Twitter, TikTok, YouTube, Instagram, Reddit, Vimeo, Twitch, etc.).
- **Tier 2 (Page Scanner & 1-Hop Link Follower)** — Extracts `<video>`, `<source>`, `og:video`, JSON-LD `VideoObject`, `<iframe>` embeds, inline script streams, and follows top-scored 1-hop video links with multi-select staging.
- **Tier 3 (Hidden Chromium Network Sniffer & Site Login)** — Intercepts JS-loaded `.m3u8`/`.mpd`/`.mp4` streams with exact `Referer` and `User-Agent` headers inside an isolated Chromium session (`persist:siphon-sniffer`). Includes one-click Site Login for X/TikTok/Instagram plus Edge/Chrome/Firefox/`cookies.txt` support.

## Output Modes

- **Video + Audio (Muxed)** — Max/4K/1440p/1080p/720p/480p/360p into `MP4`, `MKV`, or `WEBM`.
- **Audio Only** — Pure sound extracted into `MP3`, `M4A`, `WAV`, `FLAC`, or `OPUS` (`320k`–`128k`).
- **Separate Video + Audio** — Produces two clean files: `[video].mp4` (audio stripped losslessly) + `[audio].wav/.mp3/.m4a/.flac`.
- **Silent B-Roll (Video Only)** — Pure stripped video stream.

## Development & Building

```bash
npm install
npm run prepare:bins      # Bundles standalone yt-dlp.exe, ffmpeg.exe, ffprobe.exe
npm run typecheck         # Type-check React + Electron main/preload
npm test                  # Run full 3-tier + FFmpeg + cancel cleanup suite
npm run dev:electron      # Launch desktop app in dev mode
npm run dist:win          # Package Windows Portable & NSIS .exe installers
npm run sign:win          # Sign .exe artifacts with Authenticode & export trust cert
```

## Vercel Deployment (Web Companion)

This repository deploys directly to Vercel (`npm run build:web`, configured in `vercel.json`). On other devices or browsers, pair the Web Companion with Siphon's local Desktop Bridge (`Settings > Web Companion Bridge`) or grab direct media URLs directly.

## Trusting the Local Authenticode Certificate on Windows

Unsigned or self-signed `.exe` files show a Windows SmartScreen prompt on a new PC until trusted. `npm run sign:win` signs every release `.exe` with a SHA-256 Authenticode timestamped certificate and outputs `release/Siphon-Trust-Cert.cer` + `release/Trust-Siphon-Certificate.ps1`. Run `Trust-Siphon-Certificate.ps1` once on any Windows PC you own to trust Siphon cleanly.

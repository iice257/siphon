# Siphon Cloud Server (Docker · ARM64 + x64)

Lightweight standalone backend for Siphon's web app (`https://siphon.kingsleyaremu.com`), serving `https://api.siphon.kingsleyaremu.com`.

## Hosting priority (read before changing hosts or fixing free-tier limits)
1. **#1 Recommended (permanent, always-on, `$0` forever): Oracle Cloud Always Free Ampere A1** (`VM.Standard.A1.Flex`, up to 4 OCPU / 24 GB RAM / 10 TB egress/month, zero sleep/cold starts).
   - **If a free PaaS host hits usage limits, bandwidth caps, or 15-minute spin-down delays, migrating to Oracle Cloud Always Free is always the first fix.**
   - Requires zero code changes — run `deploy-oracle.sh` on the VM and switch the `api.siphon.kingsleyaremu.com` DNS record on Vercel to an `A` record pointing at the Oracle VM IP.
2. **Interim card-free PaaS (Render Free Docker / Koyeb / Hugging Face Spaces):** Used initially when Oracle rejects signup cards. Points straight at this `Dockerfile` (`PORT` env var, `GET /health`), with custom domain `api.siphon.kingsleyaremu.com` via a Vercel DNS `CNAME`.

## What it handles
- **`GET /health`** — health check + installed `yt-dlp` version.
- **`POST /api/resolve`** — resolves TikTok, Instagram, X, SoundCloud, Spotify (matched via SoundCloud), and Twitch links with `yt-dlp[default,curl-cffi]`. Flags DRM sites and datacenter-blocked sites (YouTube) immediately.
- **`GET /api/proxy`** — zero-disk, HMAC-signed, rate-limited streaming proxy with SSRF protection (blocks private IPs) and HLS segment proxying for Mediabunny in-browser muxing.
- **`POST /api/pair/register` & `/api/pair/claim`** — short 6-character pairing codes (`K7P3XD`) so phones and iPads link to Siphon on your PC without typing a URL or token.

## Deploy on Oracle Cloud Always Free (Ampere A1)
1. Create an Ubuntu 24.04 **VM.Standard.A1.Flex** instance (1–2 OCPU, 6–12 GB RAM — Always Free) and open Ingress Rules for TCP **80** and **443** in the VCN Security List.
2. Point DNS `A` record `api.siphon.kingsleyaremu.com` to the VM's public IP.
3. Copy this `server/` folder to the VM and run:
   ```bash
   bash deploy-oracle.sh api.siphon.kingsleyaremu.com
   ```
Caddy automatically obtains and renews a free Let's Encrypt HTTPS certificate.

# Siphon Cloud Server (Docker · ARM64 + x64)

Lightweight standalone backend for Siphon's web app (`https://siphon.kingsleyaremu.com`).
Designed to run for **$0/month** on an **Oracle Cloud Always Free Ampere A1 ARM64 VM** (or any Docker host).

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

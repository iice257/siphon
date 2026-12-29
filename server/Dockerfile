# Multi-arch image (works on Oracle Cloud Always Free Ampere A1 linux/arm64 and any x64 linux/amd64 VPS)
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    ffmpeg \
    python3 \
    python3-pip \
  && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default,curl-cffi]" \
  && apt-get purge -y --auto-remove python3-pip \
  && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --shell /bin/bash siphon
WORKDIR /app
COPY index.mjs ./index.mjs
RUN chown -R siphon:siphon /app

USER siphon
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8787/health || exit 1

CMD ["node", "index.mjs"]

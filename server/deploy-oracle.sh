#!/usr/bin/env bash
# Zero-touch Oracle Cloud Always Free (Ubuntu 24.04 ARM64 or x64) setup for Siphon Cloud + Caddy auto-HTTPS
set -euo pipefail

DOMAIN="${1:-api.siphon.kingsleyaremu.com}"
APP_DIR="/opt/siphon-cloud"

echo "==> Setting up Siphon Cloud for ${DOMAIN}"

# 1. Open HTTP/HTTPS ports in Oracle's Ubuntu iptables & ufw
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT || true
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT || true
if command -v netfilter-persistent >/dev/null 2>&1; then
  sudo netfilter-persistent save || true
fi
if command -v ufw >/dev/null 2>&1; then
  sudo ufw allow 80/tcp || true
  sudo ufw allow 443/tcp || true
fi

# 2. Install Docker + Compose plugin if missing
if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

# 3. Prepare app directory and persistent proxy secret
sudo mkdir -p "$APP_DIR"
sudo chown -R "$USER:$USER" "$APP_DIR"

if [ -f "./Dockerfile" ] && [ -f "./index.mjs" ]; then
  cp -f ./Dockerfile ./index.mjs ./Caddyfile ./docker-compose.yml "$APP_DIR/"
fi

cd "$APP_DIR"

if [ ! -f ".env" ]; then
  SECRET="$(openssl rand -hex 32)"
  cat > .env <<EOF
SIPHON_API_DOMAIN=${DOMAIN}
SIPHON_PROXY_SECRET=${SECRET}
CORS_ORIGIN=*
EOF
  echo "==> Generated ${APP_DIR}/.env with random SIPHON_PROXY_SECRET"
fi

# 4. Build and launch stack
sudo docker compose up -d --build

echo "==> Waiting for local health check..."
sleep 4
sudo docker exec siphon-cloud curl -fsS http://127.0.0.1:8787/health
echo ""
echo "==> Siphon Cloud is live! Once DNS A record for ${DOMAIN} points to this VM's public IP,"
echo "    Caddy will automatically issue a free Let's Encrypt HTTPS certificate."

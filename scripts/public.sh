#!/usr/bin/env bash
# Puts CreatorSync online from this Mac, free, through Tailscale Funnel (https://<mac>.<tailnet>.ts.net).
#   npm run public         start the platform, then open the public address
#   npm run public:stop    close the public address and stop the platform
# Funnel offers three public ports: 443 = website, 8443 = API, 10000 = video storage.
set -euo pipefail
cd "$(dirname "$0")/.."

ts=$(command -v tailscale || true)
[ -n "$ts" ] || ts=/Applications/Tailscale.app/Contents/MacOS/Tailscale
[ -x "$ts" ] || { echo "Install Tailscale first: https://tailscale.com/download/mac"; exit 1; }

if [ -S "$HOME/.colima/default/docker.sock" ] || command -v colima >/dev/null; then
  export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
  [ -d .data/docker-config ] && export DOCKER_CONFIG="$PWD/.data/docker-config"
fi

if [ "${1:-}" = stop ]; then
  "$ts" funnel reset
  docker compose stop
  echo "The public address is closed and the platform is stopped."
  exit 0
fi

secret() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | tr -d "\"'"; }
[ "$(secret S3_LOCAL_SECRET_KEY | wc -c)" -ge 32 ] || { echo "Set S3_LOCAL_SECRET_KEY in .env (openssl rand -hex 32)."; exit 1; }
[ "$(secret SIGNING_SECRET | wc -c)" -ge 32 ] || { echo "Set a longer SIGNING_SECRET in .env (openssl rand -hex 32)."; exit 1; }

host=$("$ts" status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["Self"]["DNSName"].rstrip(".") if d["BackendState"]=="Running" else "")')
[ -n "$host" ] || { echo "Open Tailscale and sign in, then run this again."; exit 1; }

export NODE_ENV=production AUTH_MODE=accounts
export WEB_ORIGIN="https://$host" API_PUBLIC_URL="https://$host:8443" S3_LOCAL_PUBLIC_URL="https://$host:10000"

docker info >/dev/null 2>&1 || colima start
docker compose build web            # the API address is baked into the website
docker compose up -d --no-build --wait --wait-timeout 300 postgres redis storage ml api worker web

"$ts" funnel --bg --https=8443 http://127.0.0.1:4000
"$ts" funnel --bg --https=10000 http://127.0.0.1:9000
"$ts" funnel --bg --https=443 http://127.0.0.1:3000
echo "CreatorSync is online at $WEB_ORIGIN. Keep this Mac awake."

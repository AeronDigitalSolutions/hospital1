#!/usr/bin/env bash
# Chikitsaalye deployment for a single Linux VPS (e.g. Hostinger KVM).
#
#   ./deploy.sh            Docker Compose (recommended)
#   ./deploy.sh --pm2      Native Node.js + PM2 (PostgreSQL and nginx installed on the host)
#
# Prerequisite: a filled-in .env (copy .env.example and replace every CHANGE_ME).
set -euo pipefail
cd "$(dirname "$0")"

die() { echo "ERROR: $*" >&2; exit 1; }

[ -f .env ] || die ".env not found. Run: cp .env.example .env  and fill in every value."
if grep -q "CHANGE_ME" .env; then
  die ".env still contains CHANGE_ME placeholders: $(grep -n CHANGE_ME .env | cut -d= -f1 | tr '\n' ' ')"
fi

# Read a single value from .env without executing it
envval() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }

for v in JWT_ACCESS_SECRET JWT_REFRESH_SECRET CORS_ALLOWED_ORIGINS; do
  [ -n "$(envval "$v")" ] || die "$v must be set in .env"
done
[ "$(envval JWT_ACCESS_SECRET)" != "$(envval JWT_REFRESH_SECRET)" ] || die "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ"
case "$(envval CORS_ALLOWED_ORIGINS)" in *"*"*) die "CORS_ALLOWED_ORIGINS must list exact origins, not '*'";; esac

MODE="docker"
[ "${1:-}" = "--pm2" ] && MODE="pm2"

wait_for_health() {
  local url="$1"
  echo "Waiting for $url ..."
  for _ in $(seq 1 60); do
    if curl -fsS "$url" >/dev/null 2>&1; then echo "Healthy."; return 0; fi
    sleep 2
  done
  return 1
}

if [ "$MODE" = "docker" ]; then
  command -v docker >/dev/null || die "Docker is not installed. Install it or run: ./deploy.sh --pm2"
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 plugin is required (docker compose ...)"

  for v in POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB DOMAIN; do
    [ -n "$(envval "$v")" ] || die "$v must be set in .env"
  done
  DOMAIN="$(envval DOMAIN)"
  COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)

  if [ "$(envval ALLOW_INSECURE_HTTP)" = "true" ]; then
    echo "WARNING: ALLOW_INSECURE_HTTP=true -> serving plain HTTP. Never use this with real patient data."
    export NGINX_TEMPLATE=http
  else
    export NGINX_TEMPLATE=https
    COMPOSE+=(--profile https)
    LE_EMAIL="$(envval LETSENCRYPT_EMAIL)"
    [ -n "$LE_EMAIL" ] || die "LETSENCRYPT_EMAIL must be set in .env to obtain the HTTPS certificate"
    if ! docker run --rm -v chikitsaalye_letsencrypt:/etc/letsencrypt alpine:3.20 test -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem"; then
      echo "Obtaining a Let's Encrypt certificate for $DOMAIN (port 80 must be free and DNS must point here)..."
      "${COMPOSE[@]}" stop nginx >/dev/null 2>&1 || true
      docker run --rm -p 80:80 -v chikitsaalye_letsencrypt:/etc/letsencrypt certbot/certbot:v2.11.0 \
        certonly --standalone --non-interactive --agree-tos -m "$LE_EMAIL" -d "$DOMAIN"
    fi
  fi

  echo "Building and starting containers..."
  # The API container applies migrations and seeds reference data before it starts listening.
  "${COMPOSE[@]}" up -d --build

  if [ "$NGINX_TEMPLATE" = "https" ]; then
    wait_for_health "https://$DOMAIN/api/v1/health" || { "${COMPOSE[@]}" logs --tail=80 api; die "API did not become healthy"; }
  else
    wait_for_health "http://localhost/api/v1/health" || { "${COMPOSE[@]}" logs --tail=80 api; die "API did not become healthy"; }
  fi
  "${COMPOSE[@]}" ps
  echo "Deployment complete."
  exit 0
fi

# ---------------------------------------------------------------------------
# PM2 mode
# ---------------------------------------------------------------------------
command -v node >/dev/null || die "Node.js 20 is required"
command -v pnpm >/dev/null || { corepack enable && corepack prepare pnpm@12.9.1 --activate; }
command -v pm2 >/dev/null || npm install -g pm2
[ -n "$(envval DATABASE_URL)" ] || die "DATABASE_URL must be set in .env"

echo "Installing dependencies..."
pnpm install --frozen-lockfile

echo "Building..."
pnpm build

echo "Applying database migrations..."
DATABASE_URL="$(envval DATABASE_URL)" pnpm db:deploy

echo "Seeding reference data / initial admin (idempotent)..."
NODE_ENV=production node apps/api/dist/scripts/seed.js

echo "Starting services with PM2..."
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save

wait_for_health "http://127.0.0.1:4000/api/v1/health" || { pm2 logs chikitsaalye-api --lines 80 --nostream; die "API did not become healthy"; }
pm2 status
echo "Deployment complete. Configure nginx + HTTPS using nginx/pm2-site.conf.example."

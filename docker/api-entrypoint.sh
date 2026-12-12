#!/bin/sh
# Applies database migrations and idempotent reference data before the API starts.
# If migrations fail, the container stops instead of running against a wrong schema.
set -eu

echo "[entrypoint] Applying database migrations..."
cd /app/packages/database
./node_modules/.bin/prisma migrate deploy
cd /app

echo "[entrypoint] Ensuring reference data and initial admin..."
node apps/api/dist/scripts/seed.js

exec "$@"

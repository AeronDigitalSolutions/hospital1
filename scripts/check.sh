#!/usr/bin/env bash
# Full verification: build everything, run API tests against a throwaway database, build web.
# Requires TEST_DATABASE_URL (it will be RESET) pointing at a database whose name contains "test".
set -euo pipefail
cd "$(dirname "$0")/.."

: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to a throwaway PostgreSQL database (it will be reset)}"

echo "1. Building shared packages..."
pnpm build:packages

echo "2. Type-checking and building the API..."
pnpm --filter @chikitsaalye/api build

echo "3. Running tests..."
pnpm exec vitest run

echo "4. Building the web client..."
pnpm --filter @chikitsaalye/web build

echo "All checks passed."

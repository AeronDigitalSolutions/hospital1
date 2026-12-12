# Chikitsaalye — Local Development Guide

## 1. Prerequisites

- **Node.js**: `v20.x` or higher (LTS recommended)
- **pnpm**: `v9.x` or higher (`corepack enable && corepack prepare pnpm@latest --activate`)
- **Docker & Docker Compose**: Optional but recommended for local PostgreSQL and Redis

---

## 2. Quickstart

### Step 1: Install Dependencies
```bash
pnpm install
```

### Step 2: Configure Environment
```bash
cp .env.example .env
```
For local development set `NODE_ENV=development`, point `DATABASE_URL` at your local
database, and set `CORS_ALLOWED_ORIGINS=http://localhost:3000`, `HOST=127.0.0.1`,
`TRUST_PROXY_HOPS=0`. Outside production the API falls back to clearly-labelled
development JWT secrets; in production it refuses to start without real ones.

### Step 3: Start Local Database (Docker)
```bash
docker compose up -d
```

### Step 4: Build and Run Migrations
```bash
pnpm build
pnpm db:migrate
```
Schema changes: edit `packages/database/prisma/schema.prisma`, run `pnpm db:migrate`
(creates a new folder in `prisma/migrations`), and commit that folder.

### Step 5: Seed Data
```bash
pnpm db:seed:demo
```
Creates the organisation, permissions, system roles, the UPUMS master catalogue and
demo accounts (password `DEMO_USER_PASSWORD`, default `Hospital@123`). `--demo` is refused
when `NODE_ENV=production`; production uses `pnpm db:seed` with `INITIAL_ADMIN_*` set.

To try the not-yet-built module screens (sample data only), set
`NEXT_PUBLIC_ENABLE_MODULE_PREVIEWS=true` before `pnpm dev:web`.

### Step 6: Start Development Servers
Run both API and Web concurrently:
```bash
pnpm dev
```
Or start individually:
```bash
# Start API (port 4000)
pnpm dev:api

# Start Web client (port 3000)
pnpm dev:web
```

---

## 3. Testing & Verification

Tests run against a real PostgreSQL database which is **reset on every run**:
```bash
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/chik_test pnpm test
```
The URL must contain `test`, as a guard against wiping a real database.

---

## 4. Building for Production

Compile all packages and applications:
```bash
pnpm build
```
Build outputs:
- Shared packages: `packages/*/dist`
- API service: `apps/api/dist`
- Web application: `apps/web/.next`

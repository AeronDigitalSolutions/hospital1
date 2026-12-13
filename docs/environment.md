# Chikitsaalye — Environment Configuration

All environment variables are validated at runtime via Zod in `packages/config/src/env.ts`.

## Variable Matrix

"Required" means the API refuses to start in `NODE_ENV=production` without it.

| Variable | Required | Default / Example | Purpose |
|---|---|---|---|
| `NODE_ENV` | Yes | `production` | `development`, `test` or `production`. |
| `PORT` / `HOST` | No | `4000` / `0.0.0.0` | API listen address. Use `HOST=127.0.0.1` behind a host nginx (PM2). |
| `DATABASE_URL` | Yes | `postgresql://user:pass@host:5432/db?schema=public` | PostgreSQL connection string. |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Docker | — | Database container credentials (Docker deployment). |
| `JWT_ACCESS_SECRET` | Yes | `openssl rand -base64 48` | Signs access tokens. 32+ chars, not a known default. |
| `JWT_REFRESH_SECRET` | Yes | `openssl rand -base64 48` | Signs refresh tokens. Must differ from the access secret. |
| `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` | No | `15m` / `7d` | Token lifetimes (`s`, `m`, `h`, `d`). |
| `CORS_ALLOWED_ORIGINS` | Yes | `https://hms.example.org` | Exact browser origins allowed to call the API. `*` is rejected in production. |
| `TRUST_PROXY_HOPS` | No | `1` | Reverse proxies in front of the API (nginx = 1). |
| `LOGIN_RATE_LIMIT_PER_15_MIN` | No | `20` | Login attempts per IP and per username per 15 min (per API process). |
| `DOMAIN` / `LETSENCRYPT_EMAIL` | Docker | `hms.example.org` | Public hostname and certificate contact. |
| `ALLOW_INSECURE_HTTP` | No | `false` | Serve plain HTTP for a temporary test only. |
| `HOSPITAL_CODE` / `HOSPITAL_NAME` / `FACILITY_TIMEZONE` | No | `UPUMS-MAIN` | The home hospital: creates made outside any hospital go here, and its settings fall back to these variables. Other hospitals are added in Admin › Hospitals (see `docs/multi-hospital.md`). |
| `UHID_PREFIX` | No | `UPUMS` | Home hospital's UHID prefix (`UPUMS-2026-000123`), copied into Admin › Hospitals on first start. Each hospital has its own. |
| `SETTINGS_ENCRYPTION_KEY` | Production, once a hospital stores a payment/SMS key | `openssl rand -hex 32` | Encrypts each hospital's payment and SMS secrets in the database (AES-256-GCM). Losing it means re-entering those keys. |
| `INITIAL_ADMIN_USERNAME` / `_EMAIL` / `_PASSWORD` | First deploy | — | Creates the first Super Admin if none exists (password 12+ chars). |
| `NEXT_PUBLIC_ENABLE_MODULE_PREVIEWS` | No | `false` | Shows design previews of unbuilt modules (sample data, nothing saved). Build-time. |
| `DEMO_USER_PASSWORD` | Dev only | `Hospital@123` | Password for `pnpm db:seed:demo` accounts (refused in production). |
| `TEST_DATABASE_URL` | Tests | `postgresql://.../chik_test` | Database **reset** by `pnpm test`; must contain `test`. |
| `AUDIT_LOG_ENABLED` | No | `true` | Persist audit events. |
| `LOG_LEVEL` | No | `info` | Logging verbosity. |

> [!CAUTION]
> Never commit real secrets or production credentials to git. Use environment secret managers (AWS Secrets Manager, HashiCorp Vault, Doppler) in production deployments.

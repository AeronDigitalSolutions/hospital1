# Chikitsaalye — Enterprise Digital Healthcare Operating System

> **Enterprise Teaching Hospital Operating System (UPUMS)**
> Repository Bootstrap & Architecture Foundation — `CODEx-001`

Chikitsaalye is a digital healthcare operating system engineered for tertiary teaching hospitals and high-volume clinical institutions. Built with a modular monolith first architecture, it unifies clinical operations, diagnostics, pharmacy, patient flows, and administrative governance under consistent architectural boundaries.

---

## Architecture At A Glance

```text
Web / Admin Clients                 Patient Portal
         \                               /
          \                             /
           v                           v
     ┌───────────────────────────────────────┐
     │           REST API (/api/v1)          │
     │  - Request ID Correlation             │
     │  - Centralized Error Envelopes        │
     │  - Audit Logging Engine               │
     │  - Idempotency Gate (x-idempotency)   │
     └───────────────────┬───────────────────┘
                         │
                         v
     ┌───────────────────────────────────────┐
     │    Authentication & Authorization     │
     │  - JWT Bearer Tokens                  │
     │  - RBAC (Roles & Granular Permissions)│
     └───────────────────┬───────────────────┘
                         │
                         v
     ┌───────────────────────────────────────┐
     │       Modular Application Layer       │
     │  apps/api/src/modules/ (24 Subsystems)│
     │  - patients      - encounters - opd   │
     │  - ipd           - emergency  - lab   │
     │  - radiology     - pharmacy   - billing
     └───────────────────┬───────────────────┘
                         │
                         v
     ┌───────────────────────────────────────┐
     │       Data & Persistence Layer        │
     │  - PostgreSQL 16 (Prisma 5 ORM)       │
     │  - Redis 7 (Cache & Sessions)         │
     └───────────────────────────────────────┘
```

---

## Monorepo Layout

```text
chikitsaalye/
├── apps/
│   ├── web/               # Next.js 14 App Router enterprise hospital shell
│   ├── patient/           # Patient portal foundation
│   └── api/               # Express + TypeScript modular monolith API service
│
├── packages/
│   ├── ui/                # Hospital UI shell, layouts, states, table, and forms
│   ├── database/          # Prisma client, migrations, schema, seed strategy
│   ├── auth/              # JWT issuance, password hashing, and RBAC helpers
│   ├── types/             # Domain types, DTOs, API responses, envelopes
│   ├── validation/        # Zod schemas & error formatting
│   └── config/            # Runtime environment validation & constants
│
├── infrastructure/        # Docker Compose & container configurations
├── docs/                  # Architecture, conventions, development guides
├── scripts/               # Developer automation scripts
├── .env.example           # Environment variables template
├── docker-compose.yml     # Local Postgres 16 & Redis 7 services
└── README.md
```

---

## Quickstart (local development)

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment for development
cp .env.example .env
#    then set NODE_ENV=development, DATABASE_URL to your local database,
#    CORS_ALLOWED_ORIGINS=http://localhost:3000, HOST=127.0.0.1, TRUST_PROXY_HOPS=0
#    (development may use the built-in dev JWT secrets; production never does)

# 3. Start local Postgres
docker compose up -d

# 4. Build, migrate and seed
pnpm build
pnpm db:migrate                 # creates/updates tables from prisma/migrations
pnpm db:seed:demo               # reference data + demo accounts (refused in production)

# 5. Start development servers
pnpm dev
```

Demo accounts (development only) use the password in `DEMO_USER_PASSWORD`
(default `Hospital@123`), e.g. `reg.desk`, `dr.sharma`, `superadmin`, `patient.ramesh`;
`md.office` (hospital leadership) sees the command centre and reports.

ABDM and PACS are off by default. To try them locally without real credentials, run the
simulated ABDM gateway and DICOMweb server (`cd apps/api && npx tsx test/mocks/run.ts`) and
start the API with the settings listed at the top of `apps/api/test/mocks/run.ts`. The
simulated ABHA test identities are in `apps/api/test/mocks/abdm-mock.ts` (OTP `123456`).
For ABDM sandbox certification (milestones M1–M4), follow `docs/abdm-sandbox.md`.

- **Clinical Web Shell**: [http://localhost:3000](http://localhost:3000)
- **API Health Check**: [http://localhost:4000/api/v1/health](http://localhost:4000/api/v1/health)

Production deployment: see [HOSTINGER_DEPLOYMENT_GUIDE.md](HOSTINGER_DEPLOYMENT_GUIDE.md).

### Patient mobile app

The Android/iOS patient app is in [`mobile/patient-app`](mobile/patient-app) (Expo, npm):

```bash
cd mobile/patient-app && npm ci
EXPO_PUBLIC_API_URL=http://<your-computer-ip>:4000 npx expo start   # open in Expo Go or a dev build
```

Publishing to Google Play and the App Store: [docs/APP_STORE_RELEASE.md](docs/APP_STORE_RELEASE.md).

---

## Quality & Verification

```bash
# Run API integration tests against a throwaway PostgreSQL database
# (TEST_DATABASE_URL must contain "test"; it is reset on every run)
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/chik_test pnpm test

# Build all packages and applications
pnpm build

# Run end-to-end repository check
bash scripts/check.sh
```

---

## Roadmap

- [x] **CODEx-001**: Repository Architecture & Engineering Foundation
- [ ] **CODEx-002**: Master Patient Index (MPI / UHID) & Clinical Encounter Foundation
- [ ] **CODEx-003**: Enterprise Role-Based Access Control (RBAC) & Shift Management
- [ ] **CODEx-004**: Outpatient Department (OPD) & Queue Engine
- [ ] **CODEx-005**: Emergency Triage & Resuscitation Center
- [ ] **CODEx-006**: Hospital Billing, Tariffs & PMJAY Claims

---

## Documentation

- [Architecture Blueprint](docs/architecture.md)
- [API Conventions & Error Model](docs/api-conventions.md)
- [Security Model](docs/security.md)
- [Implementation Status](docs/status.md)
- [Local Development Guide](docs/development.md)
- [Environment Variables](docs/environment.md)

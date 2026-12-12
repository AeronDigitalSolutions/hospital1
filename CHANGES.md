# Security & Reliability Remediation (November 2026)

Fixes for the issues found in the code review and the Codebase Gap Audit (P0 items).

## Must-do actions for anyone who ran the previous version
1. Generate new `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and a new database password.
2. Treat the `.env` / `env.txt` files that were shipped in the zip as exposed.
3. Remove the old demo accounts (`Hospital@123`) and the old seeded admin
   `admin@chikitsaalye.upums.ac.in` / `Admin@Chikitsaalye2024!` from any real database.

## Authentication & access control
- Removed the `demo_token_*` bypass (it granted Super Admin in production) and the
  "no token = registration desk user" development fallback.
- Production refuses to start without strong, unique, non-default secrets and with `CORS=*`.
- Users, roles, permissions and sessions moved from process memory to PostgreSQL.
- Session-bound access tokens; refresh-token rotation with theft detection; logout,
  suspension and permission changes take effect immediately.
- Privilege escalation blocked (Hospital Admin -> Super Admin, wildcard grants, self-edits).
- Login rate limiting (API + nginx), constant-time unknown-user handling, bcrypt cost 12.
- Idempotency cache scoped per user (previously one user could receive another's response).
- `trust proxy` configured so audit IPs are real and cannot be spoofed.

## Data integrity
- Patient, encounter and master-data writes no longer fall back to memory on DB failure.
- UHIDs and encounter numbers come from Postgres sequences (the in-memory counter reset on
  restart and caused silently lost registrations).
- Duplicate check, timeline and Patient 360 now read the real database.
- Patient contact/address/emergency-contact updates are now actually saved.
- Master data foreign keys stored by id (codes were stored as ids before).
- Initial Prisma migration added; audit trail persisted in `audit_events` without PHI values.

## Web
- Real login against the API; demo role switcher and quick-logins removed.
- Patient pages no longer show a different/sample patient when the API fails.
- Admin screens (users, roles, permissions, master data) read and write the API.
- Unbuilt module screens disabled by default (`NEXT_PUBLIC_ENABLE_MODULE_PREVIEWS`).
- Browser bundle no longer includes server-side auth/JWT code.
- Fixed TypeScript errors that made `next build` fail.

## Deployment
- Dockerfiles fixed (`tsconfig.base.json`, all packages built), non-root containers,
  `.dockerignore` (local `.env` was being copied into images), migrations on start.
- HTTPS with Let's Encrypt and auto-renewal; HTTP redirects to HTTPS.
- PM2 config loads the root `.env`, binds the API to localhost.
- `deploy.sh` validates `.env`, no longer hides migration failures.
- Removed `scripts/generate-module-stubs.mjs` (it overwrote real modules with unauthenticated stubs).

## Tests
- Tests run against a real PostgreSQL database; 26 new security/persistence regression tests
  (120 total).

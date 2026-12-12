# Security Model

## Authentication
- Sign-in: `POST /api/v1/auth/login`. Passwords are hashed with bcrypt (cost 12).
- A successful sign-in creates a **session row** in PostgreSQL and returns:
  - an access token (JWT, HS256, 15 min by default) carrying only `userId` + `sessionId`;
  - a refresh token (7 days) that can be used **once** (rotation). Re-using an old refresh
    token is treated as theft and terminates the whole session.
- Every request re-reads the session, account status, roles and permissions from the database,
  so logout, suspension and role/permission changes take effect immediately.
- There are no demo tokens, development bypasses or anonymous fallbacks in the API.
- Failed logins: 5 wrong passwords lock the account for 15 minutes; logins are additionally
  rate-limited per IP and per username (API) and per IP (nginx). Unknown usernames and wrong
  passwords return the same message and take the same time.

## Authorisation
- Permissions are `MODULE.ACTION` codes assigned to roles in the database.
- Only a Super Admin can assign the `SUPER_ADMIN` role, grant wildcard permissions or edit
  Super Admin accounts. Nobody can change their own roles or widen a role they hold, and a
  non-Super-Admin cannot grant permissions they do not hold themselves.
- Patients can only read their own record (checked on the server).
- Modules that are not built yet require authentication and their module permission, and
  answer `501 Not Implemented`; they never return fake success.

## Secrets and configuration
- In production the API refuses to start if `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` are
  missing, shorter than 32 characters, identical, or a known public default; if
  `CORS_ALLOWED_ORIGINS` contains `*`; or if `DATABASE_URL` is missing.
- `.env` is excluded from git and from Docker build contexts (`.dockerignore`).

## Data handling
- All clinical data is stored only in PostgreSQL; a failed write returns an error.
- UHIDs and encounter numbers come from database sequences (unique across restarts/processes).
- Audit events (logins, failed logins, patient views/searches/registrations, user/role
  changes, denied access) are stored in `audit_events`. Passwords, tokens and national-ID /
  ABHA values are not written to audit metadata; patient search terms are not logged.
- API responses are sent with `Cache-Control: no-store`.

## Browser
- The access token is kept in memory; the refresh token in `sessionStorage` (cleared when the
  tab closes). No profile or permission data is persisted in the browser.
- Next step (recommended): move the refresh token to an `httpOnly; Secure; SameSite=Strict`
  cookie and add CSRF protection, so injected scripts cannot read it.

## Transport
- nginx terminates TLS (Let's Encrypt), redirects HTTP to HTTPS and sends HSTS.
- The API trusts exactly `TRUST_PROXY_HOPS` proxies, so client IPs in audit logs cannot be
  spoofed with `X-Forwarded-For`.

## Known gaps (not yet implemented)
- MFA for privileged users, password reset flow, password breach checks.
- Encryption at rest for identifiers such as ABHA numbers (rely on disk encryption meanwhile).
- Centralised log shipping / alerting on audit events.
- Rate limits are per process; use Redis for strict global limits across many API workers.

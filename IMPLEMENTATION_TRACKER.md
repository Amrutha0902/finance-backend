# Implementation Tracker — FinLedger

Status: `Done`, `In progress`, `Pending`, `Deferred` (with reason).
"Verified" means demonstrated by an automated test or recorded command output, not only a code change.

## Phase 3 — Dependencies and test baseline

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| P3 | Dependency modernization, native test runner | High | Done | Yes | 47/47 tests, 0 audit findings | 70ee65c | — |

## Phase 4 — Application security hardening

| ID | Description | Priority | Status | Verified | Evidence (tests) | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| SEC-01 | Secure admin bootstrap: no hard-coded credentials, `admin:provision` CLI, rotation, demo seed refuses production, default-credential startup check, preflight | Critical | Done | Yes | tests/provisioning.test.js (23) | c9f1205 | Live Render deployment still runs the old seed until the owner redeploys |
| SEC-02a | JWT: no fallback secret, ≥32 bytes, HS256 only, claim validation | Critical | Done | Yes | tests/jwt.security.test.js | 016058c | — |
| SEC-02b | JWT: iss/aud, lifetime 60s–24h (default 1h), placeholder/low-entropy secret rejection, previous-secret rotation | High | Done | Yes | tests/jwt.security.test.js (32 total) | f103621 | Entropy check is heuristic; operators must still generate random secrets |
| SEC-03 | Functional rate limiting (persistent instances, per-IP + per-account, trusted proxies, 429 + Retry-After) | High | Done | Yes | tests/rateLimit.test.js (8) | 583325b | In-memory store: per-process only (documented); per-account limit can be used to delay a victim's login (documented trade-off) |
| SEC-04 | Invitation-only registration; admin password-reset tokens | Critical | Done | Yes | tests/invitations.test.js (17), tests/auth.test.js | f79c8cc | Token delivery is out of band (no e-mail service) |
| SEC-05 | Server-side sessions, logout, revocation on password/role/status change, purge job | High | Done | Yes | tests/sessions.test.js (30) | f103621 | — |
| SEC-06 | Last-admin protection, transactional checks, attribution-preserving delete | High | Done | Yes | tests/users.test.js (32) | f103621 | — |
| SEC-07 | Password policy, 72-byte limit, async bcrypt, rehash on login, change password, admin-assisted recovery | High | Done | Yes | tests/password.test.js (12), sessions, invitations | f103621, f79c8cc | Legacy passwords >72 bytes still verify on their first 72 bytes (pre-existing hashes) |
| SEC-08 | E-mail normalisation + collision-safe migration, generic auth failures, timing equalisation, strict Authorization parsing, DB-sourced roles | High | Done | Yes | tests/sessions.test.js, tests/provisioning.test.js | f103621 | — |
| SEC-09 | CSP (deny-all API, self-only Swagger scripts), body limits, malformed JSON, safe errors, request IDs, redacted structured logs, fail-closed production config | High | Done | Yes | tests/http.security.test.js (19), tests/config.test.js (11) | eaf0af3 | No CORS headers are sent (same-origin only) — intentional, see SECURITY.md |
| SEC-10 | Security regression tests incl. full RBAC matrix and OpenAPI contract | High | Done | Yes | tests/rbac.matrix.test.js (96), tests/openapi.contract.test.js (4) | (this checkpoint) | — |

## Phase 5 — Financial data integrity

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| FIN-01 | Integer minor-unit amounts with safe migration from REAL | Critical | Pending | | | | |
| FIN-02 | Strict calendar dates, ranges, query validation | High | Pending | | | | |
| FIN-03 | Transactional writes, immutable record history, soft-delete integrity | High | Pending | | | | |
| FIN-04 | Idempotency keys for record creation | Medium | Pending | | | | |
| FIN-05 | Exact aggregates, prototype-safe category grouping, deterministic pagination | High | Pending | | | | |

## Later phases

| ID | Description | Status |
|---|---|---|
| DB-* | SQLite retention decision, backup/restore, concurrency tests | Pending |
| FEAT-* | Audit API, CSV export, reports, metrics | Pending |
| TEST-* | Coverage targets, contract/migration/backup tests | Pending |
| OPS-* | Dockerfile, Compose, GitHub Actions | Pending |
| DEP-* | Deployment runbook, Render configuration | Pending |
| DOC-* | Documentation set | Pending |

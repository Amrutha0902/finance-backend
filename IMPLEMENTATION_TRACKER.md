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
| FIN-01 | Integer minor-unit amounts; migration 003 from REAL fails closed on ambiguous legacy values; single-currency ledger enforced at startup | Critical | Done | Yes | tests/money.test.js, tests/money.migration.test.js | 879e1b4 | Only two-decimal currencies are supported |
| FIN-02 | Strict calendar dates, ranges, unknown query parameters rejected | High | Done | Yes | tests/financial.integrity.test.js | 879e1b4 | — |
| FIN-03 | Transactional writes, immutable record history, soft-delete integrity | High | Done | Yes | tests/financial.integrity.test.js | 879e1b4 | — |
| FIN-04 | Idempotency keys for record creation (migration 004) | Medium | Done | Yes | tests/financial.integrity.test.js, tests/database.operations.test.js | 879e1b4 | Keys expire and are purged by the hourly cleanup job |
| FIN-05 | Exact integer aggregates, prototype-safe category grouping, deterministic pagination | High | Done | Yes | tests/dashboard.test.js, tests/financial.integrity.test.js | 879e1b4 | — |

## Phase 6 — Database

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| DB-01 | Decision: keep SQLite (WAL, synchronous=FULL, IMMEDIATE transactions, CHECK constraints) | High | Done | n/a | Decision recorded in commit 30034fe | 30034fe | Single instance only; PostgreSQL is needed if several app instances must run |
| DB-02 | `db:backup`: consistent online snapshot (VACUUM INTO), integrity + FK + schema checks, SHA-256 manifest, retention | High | Done | Yes | tests/database.operations.test.js | 30034fe, cec142a | Backups are local files; copying them off the host is an operator task |
| DB-03 | `db:restore`: dry run by default; `--confirm` moves the current DB aside, restores, re-verifies | High | Done | Yes | tests/database.operations.test.js | 30034fe | — |
| DB-04 | `db:migrate [--status]` explicit migration step | Medium | Done | Yes | tests/database.operations.test.js, tests/migrations.test.js | 30034fe | — |
| DB-05 | Cross-process concurrency: writer during backup, WAL reader isolation, SQLITE_BUSY, provisioning and idempotency races | High | Done | Yes | tests/database.operations.test.js | 30034fe, cec142a | — |

## Phase 7 — Advanced backend features

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| FEAT-01 | Monthly category budgets (migration 005) with alert thresholds and exact status maths | Medium | Done | Yes | tests/features.test.js | ba18d38 | Budgets are per calendar month (UTC) only |
| FEAT-02 | CSV export: streamed, exact amounts, spreadsheet formula-injection protection, audited | High | Done | Yes | tests/features.test.js | ba18d38 | — |
| FEAT-03 | Audit log query API (admin) | High | Done | Yes | tests/features.test.js | ba18d38 | — |
| FEAT-04 | Operational metrics by route template (admin) | Medium | Done | Yes | tests/features.test.js | ba18d38 | In-process; resets on restart; not Prometheus format |
| FEAT-05 | `Cache-Control: no-store` on all API responses | High | Done | Yes | tests/features.test.js | ba18d38 | — |
| FEAT-06 | Redis caching | Low | Deferred | n/a | — | — | Not needed: local SQLite queries take well under 1 ms; a cache would add staleness risk |

## Phase 8 — Comprehensive automated testing

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| TEST-01 | Coverage targets: ≥95% lines, ≥90% branches, ≥95% user service | High | Done | Yes | `npm run test:coverage`: 97.01% / 91.24% / 96.83% | 7b6f2df | `src/server.js` 50%, `scripts/provision-admin.js` 74% (process entry points) |
| TEST-02 | Security middleware edge cases (expired token, inactive account, unknown permission, error after response started) | High | Done | Yes | tests/middleware.edge.test.js | 7b6f2df | — |
| TEST-03 | Contract, migration and backup tests | High | Done | Yes | tests/openapi.contract.test.js, tests/migrations.test.js, tests/money.migration.test.js, tests/database.operations.test.js | various | — |

## Phase 9 — Docker and CI/CD

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| OPS-01 | Dockerfile: multi-stage, production deps only, non-root, read-only-compatible, /data volume, /ready health check, node as PID 1 for graceful SIGTERM | High | Done | Partly | Same steps run locally with Node in production mode (ready, 401, provision via stdin, login, backup) | (this commit) | Image not built locally (no Docker); first verified by the CI docker job |
| OPS-02 | compose.yaml: read-only root, cap_drop ALL, no-new-privileges, localhost-only port, named volume | Medium | Done | No | — | (this commit) | Needs Docker to run |
| OPS-03 | GitHub Actions: tests + coverage thresholds on Node 22 and 24, dependency audit, container build + smoke test (health, 401, non-root, provision, login, backup, clean shutdown) | High | Done | Partly | Threshold enforcement checked locally (exit 1 at 78% lines) | (this commit) | Only runs after an owner-approved push |
| OPS-04 | Coverage thresholds (95/90/95) enforced by `npm run test:coverage` | High | Done | Yes | Local run exit 0 at 97.01% / 91.24% / 96.72% | (this commit) | — |

## Phase 10 — Production deployment preparation

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| DEP-01 | Deployment runbook: configuration reference, Render persistent (A) and free demo (B) setups, Docker, upgrade and rollback, TRUST_PROXY verification | High | Done | Partly | Provisioning/startup steps verified locally in production mode (Phase 9) | (Phase 10 commit) | Render steps not executed (owner's account); Render features described as documented by Render |
| DEP-02 | render.yaml Blueprint (Starter plan, 1 GB disk, generated JWT_SECRET, /ready health check) | High | Done | No | Generated base64 256-bit secret accepted by secret checks | (Phase 10 commit) | Applies only to services created from the Blueprint |
| DEP-03 | Procedure to replace the live deployment's `npm run seed` start command | Critical | Done (documented) | No | docs/DEPLOYMENT.md "Updating the existing live service" | (Phase 10 commit) | **Owner action:** live service still runs the old code |

## Phase 11 — Documentation

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| DOC-01 | README rewrite: no published credentials, current features, quick start, roles, docs links | High | Done | n/a | Figures checked (534 tests, 136 RBAC checks, coverage) | (Phase 11 commit) | Screenshots predate amount_minor; CI badge works after push |
| DOC-02 | SECURITY.md: reporting, security model, known limitations | High | Done | n/a | Claims checked against code | (Phase 11 commit) | — |
| DOC-03 | docs/OPERATIONS.md: monitoring, users, secret rotation, backup/restore (incl. Render), migrations, troubleshooting | High | Done | n/a | Commands and request fields checked against scripts and validators | (Phase 11 commit) | — |

## Later phases

| ID | Description | Status |
|---|---|---|
| RES-01 | Resume entry | Done (provided in session) |

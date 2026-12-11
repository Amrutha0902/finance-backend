# Verification Report — FinLedger

All results below come from commands actually run on the local Windows 11 machine
(Node.js v24.11.1, npm 11.6.2) unless a section says otherwise. CI results appear
here only after a real GitHub Actions run has been observed.

## CI: first GitHub Actions run (a3abed8, run 48494352978)

| Job | Result |
|---|---|
| Dependency audit | Passed |
| Tests and coverage, Node 24 | Passed |
| Tests and coverage, Node 22 | **Failed**: two test files cancelled, coverage then below thresholds |
| Container build and smoke test | Skipped (depends on the test jobs) |

Cause, reproduced locally with Node v22.24.0 in a clean worktree: on Node 22,
`--test-timeout` limits each whole test file (30 s), while on Node 24 it limits each test.
`financial.integrity.test.js` and `users.test.js` take just over 30 s, so Node 22 cancelled
them. Fix: timeout raised to 300 s. After the fix, Node 22: 534/534 passed, coverage
97.01% / 91.24% / 96.72% (exit 0); Node 24: 534/534 passed.

**Second run (c5b65b3, run 48762516107): all jobs passed** — dependency audit, tests and
coverage on Node 22 and Node 24, and the container job (image build, health check, 401 for
anonymous access, non-root user, admin provisioning, login, in-container backup, clean
shutdown). This is the first verification of the Docker image.

## Checkpoint: Phase 8 complete (7b6f2df)

| Check | Command | Result |
|---|---|---|
| Full regression suite | `npm test` | 534 tests, 534 passed, 0 failed, 0 skipped, 0 cancelled |
| Coverage (src/ and scripts/, V8) | `npm run test:coverage` | Lines 97.01%, branches 91.24%, functions 96.72% |
| User service coverage | same | Lines 96.83%, branches 94.64% |
| Security middleware coverage | same | auth, authorize, error middleware: 100% lines and branches |
| Production dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |
| Full dependency audit | `npm audit` | 0 vulnerabilities |

### Behaviours demonstrated since Phase 4

| Area | Test file |
|---|---|
| Exact money parsing/formatting, REAL → integer migration (fails closed on ambiguous values) | tests/money.test.js, tests/money.migration.test.js |
| Strict dates, record history, soft delete, idempotency, exact aggregates | tests/financial.integrity.test.js, tests/dashboard.test.js |
| Online backup while another process writes, tamper/corruption detection, retention, restore, CLIs, WAL isolation, SQLITE_BUSY, multi-process races | tests/database.operations.test.js |
| Budgets, CSV export (formula injection), audit API, metrics, no-store caching | tests/features.test.js |
| Expired tokens, inactive accounts, unknown permissions, errors after response start | tests/middleware.edge.test.js |

## Checkpoint: Phase 4 complete (after 583325b + RBAC matrix)

| Check | Command | Result |
|---|---|---|
| Full regression suite | `npm test` | 322 tests, 322 passed, 0 failed, 0 skipped, 0 cancelled |
| Coverage (src/, V8, includes child processes) | `npm run test:coverage` | Lines 95.62%, branches 88.10%, functions 95.17% |
| Production dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |
| Full dependency audit | `npm audit` | 0 vulnerabilities |
| Server smoke test (scratch DB) | `node src/server.js` + `curl /health /ready /api-docs/` | 200 / 200 ready / 200 |

Coverage methodology: Node's built-in V8 coverage (`--experimental-test-coverage`)
measures byte ranges executed by V8, including child processes started by tests
(CLI scripts and the server), because they inherit `NODE_V8_COVERAGE`. Historical
Jest/Istanbul numbers instrumented source statements instead, so the two are not
directly comparable.

### Security behaviours demonstrated by tests

| Control | Test file |
|---|---|
| JWT secret quality, algorithm pinning, iss/aud, lifetime cap, rotation | tests/jwt.security.test.js |
| Sessions: revocation on logout / password change / deactivation / role change; no token storage; forged-session rejection | tests/sessions.test.js |
| Last-admin protection, concurrent demotion, attribution-preserving deletion, append-only audit log | tests/users.test.js |
| Invitation-only registration, single-use and concurrent redemption, reset tokens | tests/invitations.test.js |
| Provisioning CLI (no CLI passwords, idempotent, no escalation), demo seed refuses production, production refuses default credentials | tests/provisioning.test.js |
| Rate limits: accumulation, 429 + Retry-After, per-account, spoofed X-Forwarded-For | tests/rateLimit.test.js |
| CSP, body limits, malformed JSON, request IDs, log redaction, safe 5xx | tests/http.security.test.js |
| Every route × every role (96 checks) | tests/rbac.matrix.test.js |
| Every route documented in OpenAPI and vice versa | tests/openapi.contract.test.js |

### Not verified locally

- Docker builds locally (Docker is not installed on this machine); verified in CI instead.
- The live Render deployment (not accessed).

## Checkpoint 016058c — JWT configuration hardening

| Check | Command | Result |
|---|---|---|
| JWT security tests | `node --test tests/jwt.security.test.js` | 13 passed, 0 failed |
| Full regression suite | `npm test` | 47 passed, 0 failed, 0 skipped, 0 cancelled (12 suites) |
| Production dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |
| Full dependency audit | `npm audit` | 0 vulnerabilities |
| Whitespace check | `git diff --check` | No errors (LF/CRLF notices only) |

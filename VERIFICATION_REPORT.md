# Verification Report — FinLedger

All results below come from commands actually run on the local Windows 11 machine
(Node.js v24.11.1, npm 11.6.2) unless a section says otherwise. CI results appear
here only after a real GitHub Actions run has been observed.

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

- Docker builds (Docker is not installed on this machine).
- GitHub Actions (not yet created; requires an owner-approved push).
- The live Render deployment (not accessed).

## Checkpoint 016058c — JWT configuration hardening

| Check | Command | Result |
|---|---|---|
| JWT security tests | `node --test tests/jwt.security.test.js` | 13 passed, 0 failed |
| Full regression suite | `npm test` | 47 passed, 0 failed, 0 skipped, 0 cancelled (12 suites) |
| Production dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |
| Full dependency audit | `npm audit` | 0 vulnerabilities |
| Whitespace check | `git diff --check` | No errors (LF/CRLF notices only) |

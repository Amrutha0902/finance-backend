# Implementation Tracker — FinLedger

Status values: `Done`, `In progress`, `Pending`, `Deferred` (with reason).
"Verified" means demonstrated by an automated test or recorded command output, not just a code change.

| ID | Description | Priority | Status | Verified | Evidence | Commit | Remaining limitations |
|---|---|---|---|---|---|---|---|
| P3 | Dependency modernization, native test runner | High | Done | Yes | 47/47 tests, 0 audit findings | 70ee65c | — |
| SEC-02a | JWT: no fallback secret, ≥32 bytes, HS256 only, claim validation | Critical | Done | Yes | tests/jwt.security.test.js (13) | 016058c | Issuer/audience, lifetime cap, rotation pending (SEC-02b) |

# Session Handover — FinLedger

> Read this first when resuming. Then read `IMPLEMENTATION_TRACKER.md` (task status) and
> `VERIFICATION_REPORT.md` (evidence). The local repository is the authoritative copy;
> commits are **not pushed** until the owner explicitly approves a remote push.

## Current position

| Item | Value |
|---|---|
| Repository | `D:\FINANCE_FINAL_DEV` (remote `origin` = github.com/Amrutha0902/finance-backend) |
| Branch | `feature/finance-security-reliability` (never commit to `main`) |
| Last checkpoint commit | see `git log --oneline -1` |
| Current phase | Phase 5 — Financial data integrity |
| Next task | See "Next implementation task" below |

## Phase status

| # | Phase | Status |
|---|---|---|
| 1 | Repository setup and isolation | Completed |
| 2 | Source code audit | Completed |
| 3 | Dependency modernization and test baseline | Completed |
| 4 | Application security hardening | Completed (SEC-01…SEC-10) |
| 5 | Financial data integrity | In progress |
| 6 | Database modernization | Pending |
| 7 | Advanced backend features | Pending |
| 8 | Comprehensive automated testing | Pending |
| 9 | Docker and CI/CD | Pending |
| 10 | Production deployment preparation | Pending |
| 11 | Documentation and portfolio | Pending |
| 12 | Resume entry | Pending |

## Next implementation task

Phase 5: migration 003 converting `financial_records.amount` (REAL) to `amount_minor`
(INTEGER) with a fail-closed check for ambiguous legacy values; strict dates; record
history; idempotency keys; exact aggregates. Then update `src/db/demoSeed.js` and
`tests/helpers.js#createTestRecord`, which still insert `amount`.

## Architectural decisions so far

- **SQLite retained** (single-instance deployment; see Phase 6 for the full evaluation).
- **Versioned migrations** in `src/db/migrations` (append-only), applied at startup.
- **Sessions in SQLite**, not Redis: one process, one database file; JWT `jti` = session ID.
- **Invitation-only registration**: the ledger is shared, so open sign-up leaked data.
- **Rate limiting in memory**, created once per app; a shared store is needed only if
  several instances run, which SQLite already rules out.
- **Roles are read from the database** on every request; the token role is informational.
- Test env: `BCRYPT_COST=10`, generous rate limits; `tests/rateLimit.test.js` checks real limits.

## Breaking changes introduced on this branch

- `POST /api/auth/register` needs an invitation token (public sign-up removed).
- `npm run seed` removed; use `npm run admin:provision` and `npm run seed:demo` (dev only).
- No admin is created at startup; production refuses to start while published default passwords work.
- JWT default lifetime 1h (max 24h); tokens need a live server-side session.
- Passwords: 12+ characters, ≤72 bytes, not common.
- Validation errors on unknown fields for user update, change-password, register.

## Resume commands (PowerShell)

```powershell
cd D:\FINANCE_FINAL_DEV
git status
git branch --show-current          # must be feature/finance-security-reliability
git log --oneline -15
npm ci
npm test
npm run test:coverage
npm audit --omit=dev
npm audit
```

## Blockers / owner actions

- **Live Render deployment (owner action required).** The README documents the start
  command `npm run seed && npm start` and the public credentials `admin@finance.com / admin123`.
  If that deployment is still running, anyone can sign in as administrator. The fix exists on
  this branch only; the owner must decide when to update the live service. No live
  infrastructure has been touched.
- Docker is not installed locally, so container builds cannot be validated on this machine.
- The GitHub CLI is not installed; CI results can only be observed after the owner pushes.

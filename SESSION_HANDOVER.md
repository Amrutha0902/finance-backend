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
| Current phase | All phases complete; owner actions outstanding |
| Next task | See "Next implementation task" below |

## Phase status

| # | Phase | Status |
|---|---|---|
| 1 | Repository setup and isolation | Completed |
| 2 | Source code audit | Completed |
| 3 | Dependency modernization and test baseline | Completed |
| 4 | Application security hardening | Completed (SEC-01…SEC-10) |
| 5 | Financial data integrity | Completed (FIN-01…FIN-05) |
| 6 | Database modernization | Completed (SQLite retained; backup/restore/migrate CLIs) |
| 7 | Advanced backend features | Completed (budgets, CSV export, audit API, metrics) |
| 8 | Comprehensive automated testing | Completed (534 tests; 97.01% lines, 91.24% branches) |
| 9 | Docker and CI/CD | Completed (image and workflow unverified until pushed) |
| 10 | Production deployment preparation | Completed (runbook, render.yaml; not executed on Render) |
| 11 | Documentation and portfolio | Completed (README, SECURITY.md, docs/) |
| 12 | Resume entry | Completed (provided in session) |

## Next steps (owner actions)

1. Push the branch from an account with write access to Amrutha0902/finance-backend
   (this machine's Git identity, Amrutha200509, gets 403).
2. Confirm the CI run is green, including the first container build.
3. Open a pull request into `main`.
4. Update the live Render service (setup B) following docs/DEPLOYMENT.md →
   "Updating the existing live service", then merge the pull request.
5. Confirm `admin@finance.com` / `admin123` no longer logs in.

## Architectural decisions so far

- **SQLite retained** (single instance; WAL + synchronous=FULL). PostgreSQL only if several app instances are needed.
- **Money as integer minor units** (`amount_minor`); the ledger is single-currency (`LEDGER_CURRENCY`).
- **Backups via `VACUUM INTO`**, verified and checksummed; restore never deletes the current database.
- **Live hosting: Render free tier, setup B** (owner decision 2026-12-11): data resets on restart; administrator re-created at startup from secret env vars. `render.yaml` (setup A) is kept for a future paid deployment.
- **No Redis cache**: SQLite queries are sub-millisecond; caching would only add staleness risk.
- **Metrics in process**, keyed by route template; they reset on restart.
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
- Records: `amount` is stored as `amount_minor` (integer cents); amounts with more than two decimals are rejected; unknown query parameters return 422.
- Dates must be real calendar dates (`YYYY-MM-DD`).
- All `/api` responses carry `Cache-Control: no-store`.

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

If drive C: is short of space, set `TEMP`/`TMP` to `D:FINANCE_FINAL_DEV.tmp` before running
tests (the test helpers already place their own scratch files there).

## Blockers / owner actions

- **Live Render deployment (owner action required).** The README documents the start
  command `npm run seed && npm start` and the public credentials `admin@finance.com / admin123`.
  If that deployment is still running, anyone can sign in as administrator. The fix exists on
  this branch only; the owner must decide when to update the live service. No live
  infrastructure has been touched.
- Docker is not installed locally, so container builds cannot be validated on this machine.
- The GitHub CLI is not installed; CI results can only be observed after the owner pushes.

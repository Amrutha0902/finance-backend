# FinLedger — Secure Finance Data & Access Control API

A production-ready REST API for a shared financial ledger: income and expense records,
dashboards, budgets and exports, with invitation-only accounts, role-based access control
and an audit trail. Built with Node.js, Express and SQLite.

[![CI](https://github.com/Amrutha0902/finance-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/Amrutha0902/finance-backend/actions/workflows/ci.yml)

- **Live API reference (Swagger):** https://finance-backend-a5mq.onrender.com/api-docs
- **Health check:** https://finance-backend-a5mq.onrender.com/health

Login credentials are not published. The live service runs on Render's free tier, so it
may take up to a minute to wake up and its data is reset on restart.

---

## Highlights

| | |
|---|---|
| **Exact money** | Amounts are stored as integer cents and totals use exact integer arithmetic — no floating-point rounding errors. A migration converts legacy decimal data and refuses ambiguous values. |
| **Access control** | Admin, analyst and viewer roles, checked against the database on every request. Every route × role combination is covered by a test (130+ checks). |
| **Accounts** | Invitation-only registration, one-time password-reset tokens, server-side sessions that end on logout, password change, role change or deactivation. |
| **Data integrity** | Soft deletes, an immutable change history per record, idempotency keys for safe retries, strict date and amount validation, database `CHECK` constraints. |
| **Features** | Dashboard summaries and trends, monthly category budgets with alerts, CSV export (protected against spreadsheet formula injection), audit log and metrics APIs. |
| **Operations** | Versioned migrations, verified online backups and safe restore, `/health` and `/ready` probes, structured JSON logs with request IDs, graceful shutdown, Docker image, GitHub Actions CI. |
| **Quality** | 534 automated tests; coverage 97% lines / 91% branches, enforced in CI; `npm audit` clean. |

## Tech stack

Node.js 22+ · Express 4 · SQLite (better-sqlite3, WAL) · JWT · bcrypt · Zod · Helmet ·
express-rate-limit · OpenAPI 3 / Swagger UI · Node.js test runner + Supertest · Docker ·
GitHub Actions

## Quick start (local)

Requires Node.js 22.12 or newer.

```sh
git clone https://github.com/Amrutha0902/finance-backend.git
cd finance-backend
npm ci
cp .env.example .env
```

Set `JWT_SECRET` in `.env` to a random value:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Then create an administrator, optionally add demo data, and start the server:

```sh
npm run admin:provision -- --email you@example.com --name "Your Name"   # prompts for a password
DEMO_PASSWORD='<a strong password>' npm run seed:demo                     # optional, development only
npm run dev
```

PowerShell: `$env:DEMO_PASSWORD = "<a strong password>"; npm run seed:demo`.

Open http://localhost:3000/api-docs, call `POST /api/auth/login`, and click **Authorize**
with the returned token.

## API overview

All endpoints are documented in Swagger UI at `/api-docs`; the OpenAPI specification is in
[`src/config/openapi.json`](src/config/openapi.json) and is checked against the real routes
by a test.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/login`, `/logout`, `/register` (with invitation), `/change-password`, `/password-reset` · `GET /api/auth/me` |
| Users (admin) | `GET/POST /api/users`, `GET/PUT/DELETE /api/users/{id}`, invitations, password-reset tokens, `DELETE /api/users/{id}/sessions` |
| Records | `GET/POST /api/records`, `GET/PUT/DELETE /api/records/{id}`, `GET /api/records/{id}/history`, `GET /api/records/export` (CSV) |
| Dashboard | `GET /api/dashboard/summary`, `/recent`, `/categories`, `/trends/monthly`, `/trends/weekly` |
| Budgets | `GET/POST /api/budgets`, `GET/PUT/DELETE /api/budgets/{id}`, `GET /api/budgets/status` |
| Administration | `GET /api/admin/audit`, `GET /api/admin/metrics` |
| Probes | `GET /health`, `GET /ready` |

Amounts are accepted as numbers or decimal strings with at most two decimals
(`"1234.50"`) and returned both as `amount` and as exact integer `amount_minor` (cents).

## Roles and permissions

| Action | Viewer | Analyst | Admin |
|---|:-:|:-:|:-:|
| View records, dashboard summary, recent activity | ✅ | ✅ | ✅ |
| View category breakdown and trends | ❌ | ✅ | ✅ |
| View record history, export CSV, view budgets | ❌ | ✅ | ✅ |
| Create, update, delete records | ❌ | ❌ | ✅ |
| Manage budgets | ❌ | ❌ | ✅ |
| Manage users, invitations, sessions | ❌ | ❌ | ✅ |
| View audit log and metrics | ❌ | ❌ | ✅ |

## Project structure

```
src/
  config/        configuration (validated at startup), database, OpenAPI spec
  db/            versioned migrations, backup/restore, preflight, demo seed
  middlewares/   authentication, authorization, validation, logging, errors, security headers
  controllers/   HTTP request/response handling
  services/      business logic and database access
  routes/        route definitions
  validators/    Zod request schemas
  utils/         money, dates, CSV, JWT, passwords, logging, metrics
scripts/         CLIs: admin provisioning, backup, restore, migrate, preflight, demo seed
tests/           automated tests (unit, integration, security, concurrency)
docs/            deployment runbook and operations guide
```

## Testing

```sh
npm test                 # full suite
npm run test:coverage    # with coverage; fails below 95% lines / 90% branches / 95% functions
npm audit
```

Tests cover, among other things: every route for every role, the OpenAPI contract, token
and session security, rate limiting, exact money arithmetic and migrations, record history
and idempotency, backups taken while another process is writing, and races between
processes sharing a database.

## Deployment and operations

- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — configuration reference, Render (persistent or
  free demo), Docker, upgrades and rollback.
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — monitoring, user management, secret rotation,
  backup and restore, troubleshooting.
- [SECURITY.md](SECURITY.md) — security model, known limitations, reporting vulnerabilities.

## Design decisions

- **SQLite, single instance.** WAL mode with `synchronous=FULL` and immediate transactions
  gives the integrity needed without running a database server. Moving to PostgreSQL would
  be justified only if several API instances had to run at once.
- **Integer cents.** Floating-point amounts silently lose cents in totals; integers do not.
- **Roles from the database, not the token**, so role changes and deactivation take effect
  immediately; tokens are additionally tied to revocable server-side sessions.
- **No cache layer.** Local SQLite queries take well under a millisecond; a cache would only
  add the risk of serving stale financial data.

## Screenshots

Captured from the original version of the API; response formats have since gained fields
such as `amount_minor`.

| | |
|---|---|
| Login | ![Login](screenshots/20_login_success.png) |
| Viewer blocked from creating a record (403) | ![RBAC](screenshots/23_rbac_forbidden_viewer.png) |
| Validation error for a negative amount | ![Validation](screenshots/21_validation_negative_amount.png) |
| Filtered record list | ![Filtered records](screenshots/24_list_records_filtered.png) |
| Dashboard summary | ![Summary](screenshots/14_dashboard_summary.png) |
| Monthly trends | ![Trends](screenshots/25_dashboard_trends_monthly.png) |
| Category breakdown | ![Categories](screenshots/16_category_breakdown.png) |
| Swagger UI | ![Swagger](screenshots/26_swagger_ui_main.png) |

## Possible next steps

- A web front end for the dashboards and budgets.
- E-mail delivery for invitations, password resets and budget alerts.
- Multi-currency ledgers.
- PostgreSQL support for multi-instance deployments.

---

**Author:** Amrutha Varshini Manam

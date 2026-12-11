# Deployment Runbook

This runbook deploys FinLedger to production, mainly on Render, with notes for any
Docker host. It is written for whoever operates the service.

> **Urgent for the existing live service.** The current Render service starts with
> `npm run seed && npm start`, which publishes `admin@finance.com / admin123` as a working
> administrator login. `npm run seed` no longer exists on this branch, so deploying this
> branch with the old start command fails. Follow [Updating the existing live service](#updating-the-existing-live-service).

## 1. Choose a setup

FinLedger stores everything in one SQLite file, so the service needs a disk that survives
restarts, and it must run as a **single instance**.

| | A. Persistent (recommended for real data) | B. Free demo |
|---|---|---|
| Render plan | Paid instance (e.g. Starter) + persistent disk | Free |
| Data after restart or deploy | Kept | **Erased** (free services also restart after ~15 minutes idle) |
| First administrator | Created once from the Render Shell | Re-created on every start from secret environment variables |
| Backups | Render disk snapshots + `npm run db:backup` | Not possible (nothing persists) |
| Use for | Real financial data | Portfolio demo with throwaway data only |

## 2. Configuration reference

The server **refuses to start** in production if a required setting is missing or unsafe.

| Variable | Required | Value |
|---|---|---|
| `NODE_ENV` | Yes | `production` |
| `JWT_SECRET` | Yes | Random, ≥ 32 bytes. Generate: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Placeholders and short values are rejected. |
| `DB_PATH` | Yes (production) | Path to the database file, e.g. `/var/data/finledger.db`. Must be on the persistent disk in setup A. |
| `TRUST_PROXY` | Yes (production) | `false`, a hop count, or proxy addresses/CIDRs. Never `true`. On Render use `1` and verify (step A5). |
| `BCRYPT_COST` | No | Default 12; production requires ≥ 12. |
| `LEDGER_CURRENCY` | No | Three-letter code, default `USD`. **Cannot be changed** once records exist. |
| `JWT_EXPIRES_IN` | No | Token lifetime, 60s–24h, default `1h`. |
| `JWT_PREVIOUS_SECRET` | No | Only during secret rotation (see [OPERATIONS.md](OPERATIONS.md#rotate-the-jwt-secret)). |
| `BACKUP_DIR` | No | Where `db:backup` writes, default `./backups`. |
| `API_DOCS_ENABLED` | No | Serve Swagger UI at `/api-docs`, default `true`. |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, `error`; default `info`. |
| `PORT` | No | Render sets this automatically. |
| `RATE_LIMIT_*`, `JSON_BODY_LIMIT`, `SHUTDOWN_TIMEOUT_MS` | No | See `.env.example`. |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` | Setup B only | Used by `npm run admin:provision`. Mark `ADMIN_PASSWORD` as secret. |

## 3. Setup A — persistent deployment on Render

**A1. Create the service.** Either:
- *Blueprint:* Render dashboard → New → Blueprint → select this repository. It reads
  [`render.yaml`](../render.yaml) (Starter plan, 1 GB disk at `/var/data`, generated `JWT_SECRET`).
- *Manually:* New → Web Service, runtime Node, then set:
  - Build command: `npm ci --omit=dev`
  - Start command: `npm start`
  - Health check path: `/ready`
  - Disk: mount path `/var/data`
  - Environment: the variables in section 2, with `DB_PATH=/var/data/finledger.db`.

**A2. Deploy** and wait until the service is live. Startup applies all database migrations.

**A3. Create the first administrator** from the service's **Shell** tab:
```sh
npm run admin:provision -- --email you@example.com --name "Your Name"
```
It prompts for the password twice (12+ characters, not a common password). Passwords are
never accepted as command-line arguments.

**A4. Check the deployment:**
```sh
curl -fsS https://<your-service>.onrender.com/ready      # {"status":"ready",...}
curl -s -o /dev/null -w '%{http_code}\n' https://<your-service>.onrender.com/api/records   # 401
```
Then log in through `/api-docs` (or `POST /api/auth/login`) with the new administrator.

**A5. Verify `TRUST_PROXY`.** Make one request, open the service logs and find its
`request completed` line. Its `ip` must be **your** public IP address. If it shows a
Render-internal address instead, increase `TRUST_PROXY` by one and redeploy. A wrong value
makes rate limiting treat all users as one client (too low) or lets clients fake their
address (too high).

**A6. Set up backups.** Render takes daily snapshots of persistent disks. In addition, take
a verified backup before every deploy (see [OPERATIONS.md](OPERATIONS.md#back-up-the-database))
and periodically copy one off the host.

**A7. Invite users** with `POST /api/users/invitations` (see OPERATIONS.md). There is no
public sign-up.

## 4. Setup B — free demo on Render

Only for demonstration data: everything, including users, is erased whenever the service
restarts.

1. New → Web Service, runtime Node, plan Free.
2. Build command: `npm ci --omit=dev`
3. Start command: `npm run admin:provision && npm start`
4. Health check path: `/ready`
5. Environment variables:
   - `NODE_ENV=production`, `DB_PATH=./finledger.db`, `TRUST_PROXY=1`
   - `JWT_SECRET` (generate one; Render's *Generate* button works)
   - `ADMIN_EMAIL`, `ADMIN_NAME`, and `ADMIN_PASSWORD` (**secret**, strong, never published)
6. Deploy, then do checks A4 and A5.

Running `admin:provision` on every start is safe: when the administrator already exists it
changes nothing. Do not publish the administrator password in the README; to let visitors
try the API, invite a viewer account and share that instead, accepting that the shared
password is public.

## Updating the existing live service

**Decision (2026-12-11): the live service uses setup B (free demo).** It is on the free
tier, so it has no data that survives a deploy, and nothing needs migrating.

Render deploys the live service from `main`. The new start command only works with the new
code, and the old start command (`npm run seed`) only works with the old code, so make the
changes in this order:

1. **Environment** (Render dashboard → the service → Environment). Add or change:
   - `NODE_ENV` = `production`
   - `DB_PATH` = `./finledger.db`
   - `TRUST_PROXY` = `1`
   - `JWT_SECRET`: replace it using **Generate** (the old value may be too weak and would
     be rejected; this logs everyone out, which is harmless here)
   - `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` (a new strong password, 12+ characters,
     kept private; never reuse `admin123`)
   - Delete any variable the old version used that is no longer listed in section 2.
2. **Settings → Build & Deploy:**
   - Build command: `npm ci --omit=dev`
   - Start command: `npm run admin:provision && npm start`
   - Health check path: `/ready`

   Saving may start a deploy of the *old* code with the new settings. That deploy fails,
   and Render keeps the previous version running (free services have no disk, so failed
   deploys do not cause downtime). This is expected.
3. **Merge** the pull request for `feature/finance-security-reliability` into `main`.
   Auto-deploy builds and starts the new version.
4. **Check** (replace the URL if yours differs):
   ```sh
   curl -fsS https://finance-backend-a5mq.onrender.com/ready
   curl -s -o /dev/null -w '%{http_code}
' https://finance-backend-a5mq.onrender.com/api/records   # 401
   ```
   - Log in at `/api-docs` with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
   - Confirm `admin@finance.com` / `admin123` **fails** with 401.
   - Do check A5 (`TRUST_PROXY`) using the service logs.
5. If visitors should be able to try the API, invite a viewer account after each restart
   (data resets) or accept that only the API reference is public.

## 5. Deploying a new version

1. Read the release notes / commit log for new migrations or breaking changes.
2. **Setup A:** from the Shell, take a backup and run the read-only preflight:
   ```sh
   npm run db:backup
   npm run db:preflight
   ```
   Preflight exit code 3 means existing data would block a migration (for example
   ambiguous legacy amounts); fix the data before deploying.
3. Deploy. Migrations run at startup. On a service **with a disk**, Render stops the old
   instance before starting the new one, so a failed start means downtime until you fix
   or roll back. (Without a disk, Render keeps the old version running if the new one fails
   its health check.)
4. Check `/ready`, then log in.

**Rolling back.** Migrations only go forward. An older version reports *not ready* against
a database migrated by a newer one. To roll back after a migration, redeploy the older
commit **and** restore the backup taken in step 2 (see
[OPERATIONS.md](OPERATIONS.md#restore-a-backup)).

## 6. Other hosts (Docker)

The [`Dockerfile`](../Dockerfile) runs as a non-root user and keeps all state in `/data`.
[`compose.yaml`](../compose.yaml) shows a locked-down configuration:

```sh
cp .env.example .env            # set JWT_SECRET
docker compose up -d --build
docker compose exec api node scripts/provision-admin.js --email you@example.com --name "Your Name"
```

Behind a reverse proxy, set `TRUST_PROXY` to its hop count or address, and terminate TLS
at the proxy. Run exactly one container per database volume.

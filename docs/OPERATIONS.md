# Operations Guide

Day-to-day administration of a running FinLedger service. Commands run in the service's
shell (Render: **Shell** tab; Docker: `docker compose exec api …`, using
`node scripts/<name>.js` instead of `npm run`, because the container's filesystem is
read-only). API calls need an administrator's `Authorization: Bearer <token>` header.

## Monitoring

| What | How |
|---|---|
| Liveness | `GET /health` — the process is up. |
| Readiness | `GET /ready` — database reachable and all migrations applied; returns 503 otherwise. Use this as the platform health check. |
| Logs | One JSON object per line on stdout. Each request has a `requestId`, also returned in the `X-Request-Id` response header; quote it when investigating a user's report. Passwords, tokens and Authorization headers are redacted. |
| Metrics | `GET /api/admin/metrics` — request counts by route and status class, p50/p95/max latency, uptime, memory, database size, active sessions and records. Counters reset on restart. |
| Audit log | `GET /api/admin/audit?action=…&actorId=…&from=YYYY-MM-DD&to=YYYY-MM-DD` — logins, failed logins, user, invitation, budget and export events, newest first. Append-only. |

Worth alerting on: `/ready` failing, a rise in `5xx` in the metrics, repeated
`auth.login_failed` audit events for one account, and unexpected `user.update` events that
change roles.

## Users and access

There is no public sign-up. All user changes are recorded in the audit log.

- **Invite a user:** `POST /api/users/invitations` with `{"email": "...", "role": "viewer"|"analyst"|"admin"}`.
  The response contains a one-time token valid for 72 hours. Send it to the person over a
  trusted channel; they call `POST /api/auth/register` with
  `{"invitationToken": "...", "name": "...", "password": "..."}`. Inviting the same e-mail
  again revokes the earlier token. List or revoke with `GET /api/users/invitations` and
  `DELETE /api/users/invitations/{id}`.
- **Change role or deactivate:** `PUT /api/users/{id}` with `{"role": ...}` or
  `{"status": "inactive"}`. Takes effect immediately and ends the user's sessions.
  The last active administrator cannot be demoted, deactivated or deleted.
- **Forgotten password:** `POST /api/users/{id}/password-reset` returns a one-time token
  valid for 1 hour. The user completes it with `POST /api/auth/password-reset`
  `{"token": "...", "newPassword": "..."}`. All their sessions end.
- **Suspected account compromise:** `DELETE /api/users/{id}/sessions` signs the user out
  everywhere; then issue a password reset or deactivate the account.
- **Rotate an administrator's password from the shell** (e.g. if locked out):
  ```sh
  npm run admin:provision -- --email admin@example.com --rotate-password
  ```

## Rotate the JWT secret

Changing `JWT_SECRET` alone logs everyone out. To rotate without that:

1. Generate a new secret.
2. Set `JWT_PREVIOUS_SECRET` to the **current** secret and `JWT_SECRET` to the new one; deploy.
   Existing tokens stay valid; new tokens use the new secret.
3. After one token lifetime (`JWT_EXPIRES_IN`, default 1 hour), remove `JWT_PREVIOUS_SECRET`
   and deploy again.

If the secret has leaked, skip the overlap: set a new `JWT_SECRET` without
`JWT_PREVIOUS_SECRET`, so every existing token stops working at once.

## Back up the database

```sh
npm run db:backup                    # to BACKUP_DIR (default ./backups)
npm run db:backup -- --keep 14       # also delete all but the newest 14 backups
```

Safe while the API is running. Each backup is a consistent snapshot, checked for integrity
and foreign-key errors, with a `.json` manifest holding its SHA-256 checksum and row counts.
Backups on the same disk do not protect against losing the disk: regularly copy one
elsewhere (on Render, download it over SSH/`scp`; check Render's current docs for your plan).

## Restore a backup

The API must **not** be running during a restore.

```sh
npm run db:restore -- --from /var/data/backups/finledger-<timestamp>.db             # verify only
npm run db:restore -- --from /var/data/backups/finledger-<timestamp>.db --confirm   # restore
```

Without `--confirm` the backup is only verified (checksum, integrity, schema). With
`--confirm`, the current database is moved aside to `<DB_PATH>.pre-restore-<timestamp>` —
never deleted — and the restored file is verified again.

**On Render**, where the shell runs next to the live server: temporarily set the start
command to

```sh
npm run db:restore -- --from /var/data/backups/finledger-<timestamp>.db --confirm && npm start
```

deploy, confirm `/ready` and the data, then set the start command back to its usual value.
Delete the `.pre-restore-*` file once you are sure it is not needed.

## Migrations

The API applies pending migrations at startup. To inspect or apply them deliberately:

```sh
npm run db:migrate -- --status   # applied and pending migrations
npm run db:preflight             # read-only check that existing data can be migrated
npm run db:migrate               # apply pending migrations
```

Migrations only go forward; see [DEPLOYMENT.md](DEPLOYMENT.md#5-deploying-a-new-version)
for rollback.

## Routine maintenance

Expired sessions, one-time tokens and idempotency keys are deleted automatically every hour.
No other scheduled maintenance is needed.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Server exits at startup with a configuration error | A required variable is missing or unsafe (see DEPLOYMENT.md section 2). The log names it. |
| "Accounts accept published default passwords" at startup | An account still uses a password published by earlier versions. Rotate it with `admin:provision --rotate-password`. |
| "Stored records use … but LEDGER_CURRENCY is …" | `LEDGER_CURRENCY` was changed; set it back. |
| `/ready` returns `migrations: pending` | The database is newer or older than the code; deploy the matching version or restore a matching backup. |
| All users hit rate limits together | `TRUST_PROXY` is too low, so every request appears to come from the proxy. |
| `SQLITE_BUSY` errors | More than one instance is using the same database file. Run exactly one. |

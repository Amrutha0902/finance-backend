# Security

## Reporting a vulnerability

Please report security problems privately via GitHub's **Report a vulnerability** button
(Security tab of this repository), not in a public issue. Include steps to reproduce and
the affected version or commit.

## Security model

| Area | Design |
|---|---|
| Accounts | No public sign-up: administrators invite users with one-time, expiring tokens (stored only as SHA-256 hashes). The first administrator is created with a CLI that never accepts passwords as arguments. |
| Passwords | bcrypt (cost ≥ 12 in production), 12+ characters, ≤ 72 bytes, common passwords rejected; rehashed on login when the cost rises. Production refuses to start while any account accepts a password published by earlier versions. |
| Tokens | HS256 JWT with pinned algorithm, issuer, audience and a lifetime cap (default 1 h, max 24 h). Each token is bound to a server-side session that is revoked on logout, password change, role change and deactivation. Secrets are rejected if short, placeholders or low-variety. Secret rotation is supported. |
| Authorization | Role-based (admin, analyst, viewer). The role is read from the database on every request, never from the token. Every route × role combination is covered by an automated test. The last active administrator cannot be removed. |
| Input | Strict schemas reject unknown fields and query parameters, impossible dates and amounts with more than two decimals; JSON body size is limited. |
| Money | Stored as integer minor units; aggregates use exact integer arithmetic. Records are soft-deleted and every change is kept in an immutable history. |
| Abuse | Per-IP and per-account login rate limits with `Retry-After`; trusted proxies must be configured explicitly. |
| HTTP | Helmet security headers, deny-all Content Security Policy on the API, `Cache-Control: no-store` on all API responses. No CORS headers (same-origin only). |
| Exports | CSV export neutralises spreadsheet formulas (`= + - @`) and is audited. |
| Errors and logs | Unexpected errors return a generic message with a request ID; structured logs redact credentials. |
| Audit | Security and administrative events go to an append-only audit log, queryable by administrators. |
| Dependencies | `npm audit` (production and full) runs in CI and must report no vulnerabilities. |

## Known limitations

- Rate limits are kept in memory, per process. This matches the single-instance design
  (SQLite), but limits reset on restart.
- The per-account login limit can be used by an attacker to delay a specific user's login
  for one window (default 15 minutes).
- Invitation and reset tokens are delivered out of band; there is no e-mail service.
- Passwords longer than 72 bytes hashed by earlier versions still verify on their first
  72 bytes.
- The service has no built-in TLS; terminate HTTPS at the hosting platform or a reverse proxy.

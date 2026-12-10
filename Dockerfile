# syntax=docker/dockerfile:1

# FinLedger API container image.
#  - Production dependencies only; the native SQLite module is built in a separate stage.
#  - Runs as the unprivileged "node" user; the root filesystem can be read-only.
#  - All persistent state (database, WAL files, backups) lives in the /data volume.

ARG NODE_VERSION=24

# ── Build stage: install production dependencies ────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
# Compilers are needed only if no prebuilt better-sqlite3 binary matches this platform.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 && npm cache clean --force

# ── Runtime stage ───────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/finledger.db \
    BACKUP_DIR=/data/backups \
    TRUST_PROXY=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app

COPY --from=deps --chown=root:root /app/node_modules ./node_modules
COPY --chown=root:root package.json package-lock.json ./
COPY --chown=root:root src ./src
COPY --chown=root:root scripts ./scripts

# Application files stay owned by root (not writable by the app); only /data is.
RUN mkdir -p /data/backups && chown -R node:node /data
VOLUME ["/data"]
USER node
EXPOSE 3000

# /ready checks the database connection and that all migrations are applied.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/ready').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Run node directly (not through npm) so SIGTERM reaches the graceful-shutdown handler.
CMD ["node", "src/server.js"]

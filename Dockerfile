# syntax=docker/dockerfile:1.7
#
# Second Brain MCP — multi-stage Dockerfile.
#
# Produces two runtime images from the same monorepo build:
#   - runtime-backend : Fastify HTTP API (port 8467), owns /data/brain.db
#   - runtime-mcp     : MCP HTTP transport (port 8468), talks to backend over HTTP
#
# Base image is node:20-bookworm-slim (glibc). Alpine is intentionally avoided:
# better-sqlite3 ships prebuilt bindings for glibc; musl forces a from-source
# rebuild that is slow and fragile on arm64.
#
# Cross-arch: honors TARGETPLATFORM, builds cleanly for linux/amd64 and
# linux/arm64. Use `docker buildx build --platform=linux/amd64,linux/arm64 ...`
# to produce a multi-arch manifest.
#
# Secrets: this Dockerfile NEVER bakes secrets. All runtime config comes from
# env vars / .env at `docker compose up` time.
#
# Build individual targets:
#   docker build --target runtime-backend -t secondbrain-backend:local .
#   docker build --target runtime-mcp     -t secondbrain-mcp:local     .
# ---------------------------------------------------------------------------

ARG NODE_IMAGE=node:20-bookworm-slim
ARG PNPM_VERSION=10.32.1

# ---------------------------------------------------------------------------
# Stage 1: deps — install all workspace deps with native toolchain available.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
ARG TARGETPLATFORM
ARG PNPM_VERSION

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true

# Build toolchain for better-sqlite3 (only used in this stage; not in runtime).
# ca-certificates + git are useful for any git: deps; python3/make/g++ for
# node-gyp fallbacks when a prebuilt binary isn't available for TARGETPLATFORM.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      python3 \
      make \
      g++ \
      git \
 && rm -rf /var/lib/apt/lists/*

RUN corepack enable \
 && corepack prepare pnpm@${PNPM_VERSION} --activate

WORKDIR /repo

# Copy only manifests first to maximize layer cache hits.
COPY package.json pnpm-workspace.yaml ./
COPY pnpm-lock.yaml* ./
COPY tsconfig.base.json ./
COPY packages/backend/package.json    packages/backend/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/shared/package.json*    packages/shared/

# Prefer a frozen lockfile for reproducible builds. If the lockfile is absent
# (early bootstrap), fall back to a non-frozen install so the image still
# builds. Commit pnpm-lock.yaml ASAP to make the frozen branch the default.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store,sharing=locked \
    if [ -f pnpm-lock.yaml ]; then \
      pnpm config set store-dir /pnpm/store && \
      pnpm install --frozen-lockfile; \
    else \
      echo "WARN: pnpm-lock.yaml missing — installing without --frozen-lockfile" && \
      pnpm config set store-dir /pnpm/store && \
      pnpm install --no-frozen-lockfile; \
    fi

# ---------------------------------------------------------------------------
# Stage 2: build — compile TypeScript, then prune to prod-only deploys.
# ---------------------------------------------------------------------------
FROM deps AS build

WORKDIR /repo

# Now bring in the rest of the source tree. We explicitly exclude the heavy
# things (mobile, docs, data) via .dockerignore.
COPY tsconfig.base.json ./
COPY packages ./packages

# Build every workspace package that has a build script.
RUN pnpm -r build

# `pnpm deploy` produces a self-contained prod-only install for a single
# workspace package, with symlinks resolved and devDeps stripped. This is what
# we actually ship.
RUN pnpm deploy --filter @secondbrain/backend    --prod --legacy /prod/backend \
 && pnpm deploy --filter @secondbrain/mcp-server --prod --legacy /prod/mcp-server

# Make sure migrations ride along even if `files` in package.json changes.
RUN cp -r packages/backend/migrations /prod/backend/migrations

# ---------------------------------------------------------------------------
# Stage 3a: runtime-backend — Fastify API + SQLite.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime-backend
ARG TARGETPLATFORM

ENV NODE_ENV=production \
    PORT=8467 \
    DATABASE_PATH=/data/brain.db \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

# tini gives us proper PID 1 signal handling (SIGTERM -> graceful shutdown).
# curl is used by the HEALTHCHECK.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      tini \
      curl \
      ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Non-root user. uid 1000 matches the default host user on most Linux distros
# so bind mounts of ./data work without permission gymnastics.
RUN groupadd --system --gid 1000 app \
 && useradd  --system --uid 1000 --gid app --home /app --shell /usr/sbin/nologin app \
 && mkdir -p /app /data \
 && chown -R app:app /app /data

WORKDIR /app

# Copy the pruned prod bundle + migrations.
COPY --from=build --chown=app:app /prod/backend/ /app/

# Entrypoint: runs migrations, drops to `app`, execs node.
COPY --chown=app:app scripts/docker-entrypoint-backend.sh /usr/local/bin/docker-entrypoint-backend.sh
RUN chmod +x /usr/local/bin/docker-entrypoint-backend.sh

USER app

VOLUME ["/data"]
EXPOSE 8467

# Healthcheck hits the Fastify /health route. Uses curl so failures surface
# cleanly in `docker ps` / compose.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-8467}/health" || exit 1

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/docker-entrypoint-backend.sh"]
CMD ["node", "dist/index.js"]

# ---------------------------------------------------------------------------
# Stage 3b: runtime-mcp — MCP HTTP transport.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime-mcp
ARG TARGETPLATFORM

ENV NODE_ENV=production \
    MCP_HTTP_PORT=8468 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      tini \
      curl \
      ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 1000 app \
 && useradd  --system --uid 1000 --gid app --home /app --shell /usr/sbin/nologin app \
 && mkdir -p /app \
 && chown -R app:app /app

WORKDIR /app

COPY --from=build --chown=app:app /prod/mcp-server/ /app/

USER app

EXPOSE 8468

# MCP HTTP server should expose a simple liveness endpoint. If it doesn't yet,
# we fall back to a TCP check that just verifies the port is accepting.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${MCP_HTTP_PORT:-8468}/health" \
      || curl -fsS "http://127.0.0.1:${MCP_HTTP_PORT:-8468}/" \
      || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/http.js"]

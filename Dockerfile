# Multi-stage build for the full Context Vault stack (daemon + web UI).
#
# Final image runs both processes side-by-side under a small supervisor so
# `docker run metisos/contextvault` brings up a complete self-host install.
#
# Build:
#   docker build -t metisos/contextvault:latest .
# Run (basic — see docker-compose.yml for the production setup):
#   docker run -p 3010:3010 -p 7777:7777 \
#     -v cv-data:/data \
#     -e GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/firebase.json \
#     -e GCP_PROJECT_ID=your-firebase-project \
#     -v /local/path/to/firebase.json:/run/secrets/firebase.json:ro \
#     metisos/contextvault:latest

# ──────────────────────────────────────────────────────────────────────────
# Stage 1: build daemon
# ──────────────────────────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS daemon-build
WORKDIR /build/daemon

# native deps for better-sqlite3 + pdf-parse compilation
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY proto/package.json proto/package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY proto/tsconfig.json ./
COPY proto/src ./src
RUN npm run build

# Strip dev-only deps from node_modules so the final image is leaner.
RUN npm prune --omit=dev

# ──────────────────────────────────────────────────────────────────────────
# Stage 2: build web (Next standalone)
# ──────────────────────────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS web-build
WORKDIR /build/web

COPY proto/web/package.json proto/web/package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY proto/web/tsconfig.json proto/web/next.config.ts proto/web/postcss.config.mjs* proto/web/eslint.config.mjs* ./
COPY proto/web/app ./app
COPY proto/web/components ./components
COPY proto/web/contexts ./contexts
COPY proto/web/lib ./lib
COPY proto/web/public ./public

ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ──────────────────────────────────────────────────────────────────────────
# Stage 3: runtime
# ──────────────────────────────────────────────────────────────────────────
FROM node:20-bookworm-slim
WORKDIR /app

# tiny init so signals propagate to both child processes
RUN apt-get update && apt-get install -y --no-install-recommends \
    tini ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# daemon
COPY --from=daemon-build /build/daemon/dist /app/daemon/dist
COPY --from=daemon-build /build/daemon/node_modules /app/daemon/node_modules
COPY --from=daemon-build /build/daemon/package.json /app/daemon/package.json

# web (Next standalone bundle is self-contained)
COPY --from=web-build /build/web/.next/standalone /app/web
COPY --from=web-build /build/web/.next/static /app/web/.next/static
COPY --from=web-build /build/web/public /app/web/public

# entrypoint launches both
COPY docker/entrypoint.sh /usr/local/bin/cv-entrypoint
RUN chmod +x /usr/local/bin/cv-entrypoint

EXPOSE 3010 7777

# Data dir (SQLite + blobstore). Mount a named volume here in production.
VOLUME ["/data"]
ENV RCOM_ROOT=/data \
    NODE_ENV=production \
    DAEMON_PORT=7777 \
    PORT=3010 \
    HOSTNAME=0.0.0.0 \
    DAEMON_URL=http://localhost:7777

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/cv-entrypoint"]

#!/bin/bash
# Production launcher for the Context Vault web UI (Next.js standalone build).

set -euo pipefail

set -a
# shellcheck disable=SC1091
source /etc/contextvault/contextvault.env
set +a

# Next standalone respects PORT + HOSTNAME from env.
# The standalone bundle is a self-contained dir with its own node_modules.
cd /root/filetesting/proto/web/.next/standalone
exec /root/.nvm/versions/node/v20.19.6/bin/node server.js

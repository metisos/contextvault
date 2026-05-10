#!/bin/bash
# Production launcher for the Context Vault daemon.
# Reads /etc/contextvault/contextvault.env and exec's the daemon dist build.

set -euo pipefail

# Load env (PORT, RCOM_ROOT, ANTHROPIC_API_KEY, etc.)
set -a
# shellcheck disable=SC1091
source /etc/contextvault/contextvault.env
set +a

# Override PORT for the daemon (the env file's PORT is for the web UI).
export PORT="${DAEMON_PORT:-7787}"

cd /root/filetesting/proto
exec /root/.nvm/versions/node/v20.19.6/bin/node dist/index.js

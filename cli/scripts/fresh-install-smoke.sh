#!/usr/bin/env bash
# Fresh-install smoke — the release gate that would have caught the 0.5.0
# fresh-install breakage (daemon_not_found: every prior e2e ran inside this
# repo, where the dev fallback paths papered over the broken package
# resolution).
#
# Packs client + daemon + cli from the working tree, installs the TARBALLS into
# an isolated prefix + HOME (npm overrides pin the unpublished companion
# versions), then drives the full local-vault flow exactly as a new user would:
# init → push → cat → push --force → hybrid search → agent register + tokened
# curl WITHOUT X-Org-Id → agent perms → watch re-sync of a CHANGED file →
# mcp smoke → local stop. Every step here is either a v0.5.0 bug or a V8
# feature — keep it that way.
#
# Usage: bash cli/scripts/fresh-install-smoke.sh   (from the repo root)
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d /tmp/cv-fresh-smoke-XXXXXX)"
trap 'HOME="$WORK/home" "$WORK/app/node_modules/.bin/cv" local stop >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

PORT=7913
export EMBED_BACKEND=test   # deterministic vectors; no Nomic download in CI

step() { printf '  %s... ' "$1"; }
ok() { echo "✓"; }

echo "Building + packing working-tree packages into $WORK"
(cd "$REPO/proto" && npm run build --silent) >/dev/null
(cd "$REPO/cli" && npm run build --silent) >/dev/null
(cd "$REPO/client" && npm pack --silent --pack-destination "$WORK") >/dev/null
(cd "$REPO/proto"  && npm pack --silent --pack-destination "$WORK") >/dev/null
(cd "$REPO/cli"    && npm pack --silent --pack-destination "$WORK") >/dev/null
CLIENT_TGZ=$(ls "$WORK"/contextvault-client-*.tgz)
DAEMON_TGZ=$(ls "$WORK"/contextvault-daemon-*.tgz)
CLI_TGZ=$(ls "$WORK"/metisos-contextvault-*.tgz)

mkdir -p "$WORK/app" "$WORK/home"
cat > "$WORK/app/package.json" <<EOF
{
  "name": "cv-fresh-smoke", "private": true,
  "dependencies": { "@metisos/contextvault": "file:$CLI_TGZ" },
  "overrides": {
    "contextvault-daemon": "file:$DAEMON_TGZ",
    "contextvault-client": "file:$CLIENT_TGZ"
  }
}
EOF

step "npm install from tarballs (no repo paths reachable)"
(cd "$WORK/app" && npm install --silent --no-audit --no-fund) >/dev/null
ok

CV="$WORK/app/node_modules/.bin/cv"
export HOME="$WORK/home"
unset CONTEXTVAULT_DAEMON_BIN   # the 0.5.0 workaround must NOT be needed

step "cv init resolves its bundled daemon (0.5.0 bug #1)"
"$CV" init --port $PORT --json | grep -q '"ok":true'
ok

step "cv push creates a doc (byte count present, 0.5.0 cosmetic)"
echo "# Kubernetes deployment pipeline runbook" > "$WORK/doc.md"
OUT=$("$CV" push "$WORK/doc.md" notes --quiet)
echo "$OUT" | grep -q "bytes"
# NB: a bare `! grep` is exempt from set -e — use an if so this actually gates.
if echo "$OUT" | grep -q "undefined"; then echo "push printed 'undefined': $OUT"; exit 1; fi
ok

step "cv cat reads it back (0.5.0 bug #2)"
"$CV" cat ctx://local/notes/doc.md --quiet | grep -q "Kubernetes"
ok

step "cv push --force updates via ?uri= PUT (0.5.0 bug #2)"
echo "# Kubernetes deployment pipeline runbook v2" > "$WORK/doc.md"
"$CV" push "$WORK/doc.md" notes --force --quiet | grep -q "new version"
"$CV" cat ctx://local/notes/doc.md --quiet | grep -q "v2"
ok

step "hybrid search runs the semantic lane (V8)"
for i in $(seq 1 40); do
  RESP=$(curl -sf "http://127.0.0.1:$PORT/search?q=kubernetes+deployment&mode=hybrid" \
    -H "Authorization: Bearer owner" -H "X-Org-Id: local")
  echo "$RESP" | grep -q '"mode":"hybrid"' || { echo "mode not hybrid: $RESP"; exit 1; }
  echo "$RESP" | grep -q '"semantic"' && break
  sleep 0.25
  [ "$i" = 40 ] && { echo "semantic lane never matched: $RESP"; exit 1; }
done
ok

step "agent register + tokened curl WITHOUT X-Org-Id (0.5.0 bug #3)"
"$CV" agent register "Smoke Bot" --quiet >/dev/null 2>&1 || "$CV" agent register "Smoke Bot" >/dev/null
TOKEN=$(cat "$HOME/.contextvault/agents/smoke-bot.token")
curl -sf "http://127.0.0.1:$PORT/catalog" -H "Authorization: Bearer $TOKEN" | grep -q artifact_count
ok

step "agent perms defaults are read/create/update_own"
"$CV" agent perms smoke-bot --json | grep -q '"update_own":true'
"$CV" agent perms smoke-bot --json | grep -q '"delete":false'
ok

step "cv watch --once re-syncs a CHANGED file (0.5.0 bug #2, watch variant)"
mkdir -p "$WORK/sync" && echo "first draft" > "$WORK/sync/note.md"
"$CV" watch "$WORK/sync" --to notes/synced --once --quiet >/dev/null
echo "second draft" > "$WORK/sync/note.md"
"$CV" watch "$WORK/sync" --to notes/synced --once --quiet >/dev/null
"$CV" cat ctx://local/notes/synced/note.md --quiet | grep -q "second draft"
ok

step "cv mcp serves the vault over MCP"
(cd "$REPO/cli" && MCP_TEST_HOME="$HOME" PATH="$WORK/app/node_modules/.bin:$PATH" npx tsx scripts/mcp-smoke.ts) >/dev/null 2>&1
ok

step "cv local stop"
"$CV" local stop >/dev/null
ok

echo ""
echo "fresh-install smoke: ALL PASSED"

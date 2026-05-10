#!/usr/bin/env bash
# Two-daemon peer-sync demo.
# A on :7777 is the source. B on :7778 subscribes to A's SSE and replicates.
# Writes go only to A; B's store is populated purely by the sync path.
set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf .rcom-a .rcom-b
mkdir -p .rcom-a .rcom-b

wait_up() { local port=$1; for _ in {1..20}; do curl -sf "localhost:$port/health" >/dev/null && return; sleep 0.2; done; echo "daemon on :$port never came up"; return 1; }
act() { curl -sS "$@"; }

# --- start A ---
PORT=7777 RCOM_ROOT=.rcom-a npx tsx src/index.ts > /tmp/A.log 2>&1 &
A_PID=$!
wait_up 7777

# seed A: actor + grant + peer-reader
act -X POST localhost:7777/actors -H 'Content-Type: application/json' \
  -d '{"actor_id":"human-alex","actor_type":"human","name":"Alex"}' >/dev/null
act -X POST localhost:7777/actors -H 'Content-Type: application/json' \
  -d '{"actor_id":"peer-b","actor_type":"agent","name":"Peer B","agent_class":"peer"}' >/dev/null
act -X POST localhost:7777/permissions -H 'Content-Type: application/json' \
  -d '{"actor_id":"human-alex","artifact_pattern":"ctx://acme/**","operations":["read","write"]}' >/dev/null
act -X POST localhost:7777/permissions -H 'Content-Type: application/json' \
  -d '{"actor_id":"peer-b","artifact_pattern":"ctx://acme/**","operations":["read"]}' >/dev/null

# --- start B with peer pointing at A ---
PORT=7778 RCOM_ROOT=.rcom-b RCOM_PEER_URL=http://localhost:7777 RCOM_PEER_ACTOR=peer-b \
  npx tsx src/index.ts > /tmp/B.log 2>&1 &
B_PID=$!
wait_up 7778

# B needs its own actor grant so the local read (below) succeeds
act -X POST localhost:7778/actors -H 'Content-Type: application/json' \
  -d '{"actor_id":"human-bob","actor_type":"human","name":"Bob"}' >/dev/null
act -X POST localhost:7778/permissions -H 'Content-Type: application/json' \
  -d '{"actor_id":"human-bob","artifact_pattern":"ctx://acme/**","operations":["read"]}' >/dev/null

# give B's peer client a beat to connect
sleep 0.8

echo "========== WRITE ON A =========="
act -X POST localhost:7777/artifacts -H 'Content-Type: application/json' -H 'X-Actor-Id: human-alex' \
  -d '{"uri":"ctx://acme/engineering/auth-design","name":"Auth Design","content_type":"text/markdown","content":"# Auth Design\n\nv1 content.","summary":"initial"}' | jq -c

act -X POST localhost:7777/edges -H 'Content-Type: application/json' -H 'X-Actor-Id: human-alex' \
  -d '{"source_uri":"ctx://acme/engineering/auth-design","target_uri":"ctx://acme/compliance/data-retention","edge_type":"cites"}' | jq -c

sleep 0.4

echo
echo "========== READ FROM B (should have replicated) =========="
act "localhost:7778/artifacts?uri=ctx://acme/engineering/auth-design" -H 'X-Actor-Id: human-bob' | jq '{uri:.artifact.uri,version:.version.version,hash:.version.content_hash,content:.content}'

echo
echo "========== B's EDGES =========="
act "localhost:7778/edges?source=ctx://acme/engineering/auth-design" -H 'X-Actor-Id: human-bob' | jq -c

echo
echo "========== UPDATE ON A (v2) =========="
act -X PUT "localhost:7777/artifacts?uri=ctx://acme/engineering/auth-design" -H 'Content-Type: application/json' -H 'X-Actor-Id: human-alex' \
  -d '{"content":"# Auth Design\n\nv2 content with PKCE details.","summary":"expand PKCE"}' | jq -c

sleep 0.4

echo
echo "========== READ v2 FROM B =========="
act "localhost:7778/artifacts?uri=ctx://acme/engineering/auth-design" -H 'X-Actor-Id: human-bob' | jq '{uri:.artifact.uri,head:.artifact.head_version,content:.content}'

echo
echo "========== B's HISTORY =========="
act "localhost:7778/artifacts/history?uri=ctx://acme/engineering/auth-design" -H 'X-Actor-Id: human-bob' | jq '.versions | map({version,author_id,summary,content_hash})'

echo
echo "========== DELETE EDGE ON A =========="
act -X DELETE "localhost:7777/edges?source=ctx://acme/engineering/auth-design&type=cites&target=ctx://acme/compliance/data-retention" -H 'X-Actor-Id: human-alex' | jq -c
sleep 0.4
echo "B's edges now:"
act "localhost:7778/edges?source=ctx://acme/engineering/auth-design" -H 'X-Actor-Id: human-bob' | jq -c

kill $A_PID $B_PID 2>/dev/null || true
wait 2>/dev/null || true

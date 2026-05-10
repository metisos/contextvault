#!/usr/bin/env bash
# THE MONEY SHOT demo.
# Two daemons, two FUSE mounts. Save a file through Finder/VS Code/shell on
# machine A; the identical file appears under the mount on machine B —
# with full version history and original authorship preserved.
set -euo pipefail
cd "$(dirname "$0")/.."

MA=/tmp/mount-a
MB=/tmp/mount-b

cleanup() {
  [[ -n "${A_PID:-}" ]] && kill $A_PID 2>/dev/null || true
  [[ -n "${B_PID:-}" ]] && kill $B_PID 2>/dev/null || true
  sleep 1
  fusermount -u "$MA" 2>/dev/null || true
  fusermount -u "$MB" 2>/dev/null || true
}
trap cleanup EXIT

rm -rf .rcom-a .rcom-b "$MA" "$MB"
mkdir -p "$MA" "$MB"

echo ">>> starting daemon A on :7777, mount=$MA"
PORT=7777 RCOM_ROOT=.rcom-a RCOM_MOUNT=$MA RCOM_ORG=acme RCOM_FUSE_ACTOR=alex RCOM_FUSE_TRACE=${TRACE:-0} \
  npx tsx src/index.ts > /tmp/A.log 2>&1 &
A_PID=$!

echo ">>> starting daemon B on :7778, mount=$MB, peer=A"
PORT=7778 RCOM_ROOT=.rcom-b RCOM_MOUNT=$MB RCOM_ORG=acme RCOM_FUSE_ACTOR=bob \
  RCOM_PEER_URL=http://localhost:7777 RCOM_PEER_ACTOR=peer-b \
  npx tsx src/index.ts > /tmp/B.log 2>&1 &
B_PID=$!

for i in {1..30}; do
  curl -sf localhost:7777/health >/dev/null && curl -sf localhost:7778/health >/dev/null && break
  sleep 0.3
done
# Wait for both FUSE mounts to be actually usable (ls returns 0 and shows nothing yet)
for i in {1..30}; do
  ls "$MA" >/dev/null 2>&1 && ls "$MB" >/dev/null 2>&1 && grep -q fuse /tmp/A.log && grep -q fuse /tmp/B.log && break
  sleep 0.2
done
probe_mount() {
  local m=$1
  for i in {1..20}; do
    # stat on the mount root through FUSE — if the op returns, FUSE is alive.
    if stat -c%F "$m" 2>/dev/null | grep -q directory; then
      # Extra round: make sure a getattr on a nonexistent path completes quickly
      stat "$m/__probe__" >/dev/null 2>&1 || true
      return 0
    fi
    sleep 0.2
  done
  return 1
}
probe_mount "$MA" || { echo "mount A never came ready"; exit 1; }
probe_mount "$MB" || { echo "mount B never came ready"; exit 1; }

# seed actors and grants on A
seed() {
  local port=$1; local actor=$2
  curl -sS -X POST localhost:$port/actors -H 'Content-Type: application/json' \
    -d "{\"actor_id\":\"$actor\",\"actor_type\":\"human\",\"name\":\"$actor\"}" >/dev/null
  curl -sS -X POST localhost:$port/permissions -H 'Content-Type: application/json' \
    -d "{\"actor_id\":\"$actor\",\"artifact_pattern\":\"ctx://acme/**\",\"operations\":[\"read\",\"write\"]}" >/dev/null
}

seed 7777 alex
curl -sS -X POST localhost:7777/actors -H 'Content-Type: application/json' \
  -d '{"actor_id":"peer-b","actor_type":"agent","name":"Peer B","agent_class":"peer"}' >/dev/null
curl -sS -X POST localhost:7777/permissions -H 'Content-Type: application/json' \
  -d '{"actor_id":"peer-b","artifact_pattern":"ctx://acme/**","operations":["read"]}' >/dev/null
seed 7778 bob

sleep 0.6   # let B's peer client hook up the SSE

echo
echo "╔══════════════════════════════════════════════════════════╗"
echo "║  STEP 1: Alex saves a file on machine A via FUSE         ║"
echo "╚══════════════════════════════════════════════════════════╝"
echo "# Auth Design" >  $MA/engineering/auth.md
echo ""          >> $MA/engineering/auth.md
echo "OAuth 2.0 with PKCE for all public clients." >> $MA/engineering/auth.md
echo "JWTs for service-to-service. 15-min access + 7-day refresh." >> $MA/engineering/auth.md
echo
echo "  Contents of $MA/engineering/auth.md:"
sed 's/^/    /' $MA/engineering/auth.md

sleep 0.8

echo
echo "╔══════════════════════════════════════════════════════════╗"
echo "║  STEP 2: Does the file exist on machine B?               ║"
echo "╚══════════════════════════════════════════════════════════╝"
echo "  ls $MB/engineering/"
ls -la $MB/engineering/ 2>&1 | sed 's/^/    /'
echo
echo "  cat $MB/engineering/auth.md"
sed 's/^/    /' $MB/engineering/auth.md

echo
echo "╔══════════════════════════════════════════════════════════╗"
echo "║  STEP 3: Alex edits the file on A                        ║"
echo "╚══════════════════════════════════════════════════════════╝"
cat > $MA/engineering/auth.md <<'EOF'
# Auth Design (v2)

OAuth 2.0 with PKCE for all public clients.
JWTs for service-to-service.
Short-lived access tokens: 15 min.
Rotating refresh tokens: 7 day max.
Added rate-limit bypass for internal agents.
EOF

sleep 0.8

echo "  cat $MB/engineering/auth.md  (on B, after A's edit)"
sed 's/^/    /' $MB/engineering/auth.md

echo
echo "╔══════════════════════════════════════════════════════════╗"
echo "║  STEP 4: Version history on B                            ║"
echo "╚══════════════════════════════════════════════════════════╝"
curl -sS "localhost:7778/artifacts/history?uri=ctx://acme/engineering/auth" -H 'X-Actor-Id: bob' \
  | jq '.versions | map({version, author_id, bytes: .content_bytes, hash: (.content_hash[0:16])})'

echo
echo "╔══════════════════════════════════════════════════════════╗"
echo "║  STEP 5: Alex adds a typed edge (citation) on A          ║"
echo "╚══════════════════════════════════════════════════════════╝"
curl -sS -X POST localhost:7777/edges -H 'Content-Type: application/json' -H 'X-Actor-Id: alex' \
  -d '{"source_uri":"ctx://acme/engineering/auth","target_uri":"ctx://acme/compliance/data-retention","edge_type":"cites","summary":"references retention requirements"}' | jq -c

sleep 0.4

echo "  B sees the edge:"
curl -sS "localhost:7778/edges?source=ctx://acme/engineering/auth" -H 'X-Actor-Id: bob' \
  | jq '.edges | map({edge_type, target: .target_uri, author: .author_id})'

echo
echo "╔══════════════════════════════════════════════════════════╗"
echo "║  DONE.                                                   ║"
echo "║  A wrote a file via POSIX. B got the same file via POSIX.║"
echo "║  Full version history + edges + authorship all preserved.║"
echo "╚══════════════════════════════════════════════════════════╝"

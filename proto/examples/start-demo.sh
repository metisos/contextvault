#!/usr/bin/env bash
# Boots the full demo: two daemons, two FUSE mounts, seeded actors, the UI.
# Leaves everything running until you Ctrl-C.
#
#   Machine A:  http://localhost:7777   mount at /tmp/mount-a
#   Machine B:  http://localhost:7778   mount at /tmp/mount-b   (syncs from A)
set -euo pipefail
cd "$(dirname "$0")/.."

MA=/tmp/mount-a
MB=/tmp/mount-b

cleanup() {
  echo
  echo "stopping..."
  [[ -n "${A_PID:-}" ]] && kill $A_PID 2>/dev/null || true
  [[ -n "${B_PID:-}" ]] && kill $B_PID 2>/dev/null || true
  sleep 1.2
  fusermount -u "$MA" 2>/dev/null || true
  fusermount -u "$MB" 2>/dev/null || true
  echo "stopped."
}
trap cleanup EXIT INT TERM

rm -rf .rcom-a .rcom-b "$MA" "$MB"
mkdir -p "$MA" "$MB"

echo ">>> starting daemon A on :7777, mount=$MA"
PORT=7777 RCOM_ROOT=.rcom-a RCOM_MOUNT=$MA RCOM_ORG=acme RCOM_FUSE_ACTOR=alex \
  RCOM_LABEL='Machine A (alex)' \
  npx tsx src/index.ts > /tmp/rcom-a.log 2>&1 &
A_PID=$!

echo ">>> starting daemon B on :7778, mount=$MB, peer=A"
PORT=7778 RCOM_ROOT=.rcom-b RCOM_MOUNT=$MB RCOM_ORG=acme RCOM_FUSE_ACTOR=bob \
  RCOM_LABEL='Machine B (bob)' \
  RCOM_PEER_URL=http://localhost:7777 RCOM_PEER_ACTOR=peer-b \
  npx tsx src/index.ts > /tmp/rcom-b.log 2>&1 &
B_PID=$!

# Wait for HTTP
for i in {1..30}; do
  curl -sf localhost:7777/health >/dev/null && curl -sf localhost:7778/health >/dev/null && break
  sleep 0.3
done
# Wait for FUSE to be alive
for i in {1..20}; do
  stat -c%F "$MA" 2>/dev/null | grep -q directory && stat -c%F "$MB" 2>/dev/null | grep -q directory && break
  sleep 0.2
done

# Seed actors + grants on both daemons
seed() {
  local port=$1 actor=$2 type=${3:-human} cls=${4:-}
  local body
  if [[ "$type" == "agent" ]]; then
    body="{\"actor_id\":\"$actor\",\"actor_type\":\"agent\",\"name\":\"$actor\",\"agent_class\":\"${cls:-agent}\"}"
  else
    body="{\"actor_id\":\"$actor\",\"actor_type\":\"human\",\"name\":\"$actor\"}"
  fi
  curl -sS -X POST "localhost:$port/actors" -H 'Content-Type: application/json' -d "$body" >/dev/null || true
}
grant() {
  local port=$1 actor=$2 pattern=$3 ops=$4
  curl -sS -X POST "localhost:$port/permissions" -H 'Content-Type: application/json' \
    -d "{\"actor_id\":\"$actor\",\"artifact_pattern\":\"$pattern\",\"operations\":$ops}" >/dev/null || true
}

# A
seed 7777 alex
grant 7777 alex 'ctx://acme/**' '["read","write"]'
seed 7777 peer-b agent peer
grant 7777 peer-b 'ctx://acme/**' '["read"]'
seed 7777 ui-viewer
grant 7777 ui-viewer 'ctx://**' '["read","write"]'

# B
seed 7778 bob
grant 7778 bob 'ctx://acme/**' '["read","write"]'
seed 7778 ui-viewer
grant 7778 ui-viewer 'ctx://**' '["read","write"]'

# Seed a couple of starter artifacts so the desktop isn't empty on first load
curl -sS -X POST localhost:7777/artifacts -H 'Content-Type: application/json' -H 'X-Actor-Id: alex' \
  -d '{"uri":"ctx://acme/engineering/welcome","name":"welcome","content_type":"text/markdown","content":"# Welcome to RCOM\n\nThis file is a ContextSync artifact. Open it in any app under /tmp/mount-a/. When you save, machine B will receive the change.\n\nTry editing `/tmp/mount-a/engineering/welcome.md` in your editor.\n"}' >/dev/null
curl -sS -X POST localhost:7777/artifacts -H 'Content-Type: application/json' -H 'X-Actor-Id: alex' \
  -d '{"uri":"ctx://acme/compliance/data-retention","name":"data-retention","content_type":"text/markdown","content":"# Data Retention Policy\n\nUser data is retained for 90 days, after which it is purged.\n"}' >/dev/null
curl -sS -X POST localhost:7777/edges -H 'Content-Type: application/json' -H 'X-Actor-Id: alex' \
  -d '{"source_uri":"ctx://acme/engineering/welcome","target_uri":"ctx://acme/compliance/data-retention","edge_type":"cites"}' >/dev/null

# Give SSE a breath to propagate seed
sleep 0.8

cat <<BANNER

┌──────────────────────────────────────────────────────────────────┐
│                                                                  │
│   RCOM demo is live.                                             │
│                                                                  │
│   Open two browser tabs:                                         │
│                                                                  │
│     Machine A  →  http://localhost:7777                          │
│     Machine B  →  http://localhost:7778                          │
│                                                                  │
│   Files live at these POSIX mounts:                              │
│                                                                  │
│     A:  $MA/                                                │
│     B:  $MB/                                                │
│                                                                  │
│   Try any of these from another terminal:                        │
│                                                                  │
│     \$ cat > $MA/engineering/new-note.md                   │
│     > # A note                                                   │
│     > ^D                                                         │
│                                                                  │
│     \$ ls $MB/engineering/                                  │
│     \$ cat $MB/engineering/new-note.md                      │
│                                                                  │
│   Watch both browser tabs update live as you write.              │
│                                                                  │
│   Ctrl-C here to stop everything.                                │
│                                                                  │
└──────────────────────────────────────────────────────────────────┘

logs: tail -f /tmp/rcom-a.log /tmp/rcom-b.log

BANNER

# Park the script so cleanup trap fires on Ctrl-C
wait

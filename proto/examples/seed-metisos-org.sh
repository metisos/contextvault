#!/usr/bin/env bash
# Seeds a representative cross-functional organization into a running
# MetisOS Context Vault. Demonstrates the universal-substrate claim:
# every domain (engineering, sales, compliance, legal, hr, exec) holds
# artifacts, and typed edges trace decisions across the org.
#
# Usage:
#   PORT=7777 ACTOR=alex ORG=acme bash examples/seed-metisos-org.sh
#
# Requires: jq, curl, a daemon listening on $PORT, and the actor must
# already exist with grants over ctx://$ORG/**

set -euo pipefail

PORT=${PORT:-7777}
ACTOR=${ACTOR:-alex}
ORG=${ORG:-acme}
BASE="http://localhost:${PORT}"

if ! command -v jq >/dev/null 2>&1; then
  echo "this script needs jq installed" >&2; exit 1
fi
if ! curl -sf "${BASE}/health" >/dev/null; then
  echo "no daemon at ${BASE} — start one first (examples/start-demo.sh)" >&2; exit 1
fi

# create artifact: art <id-suffix> <name> <content>
art() {
  local id="$1" name="$2" content="$3"
  local uri="ctx://${ORG}/${id}"
  curl -sS -X POST "${BASE}/artifacts" \
    -H 'Content-Type: application/json' \
    -H "X-Actor-Id: ${ACTOR}" \
    -d "$(jq -n --arg uri "$uri" --arg name "$name" --arg content "$content" \
           '{uri:$uri, name:$name, content_type:"text/markdown", content:$content, summary:"seed"}')" \
    >/dev/null
  echo "  + ${uri}"
}

# create edge: edge <source-id> <type> <target-id>
edge() {
  local src="ctx://${ORG}/$1" type="$2" tgt="ctx://${ORG}/$3"
  curl -sS -X POST "${BASE}/edges" \
    -H 'Content-Type: application/json' \
    -H "X-Actor-Id: ${ACTOR}" \
    -d "$(jq -n --arg s "$src" --arg t "$tgt" --arg e "$type" \
           '{source_uri:$s, target_uri:$t, edge_type:$e}')" \
    >/dev/null
  echo "    └─ ${type} → ${3}"
}

echo "seeding MetisOS organization corpus into ${BASE} (org=${ORG}, actor=${ACTOR})"
echo

echo "== ENGINEERING =="

art "engineering/postmortem-q3" "Postmortem: Q3 Outage" "$(cat <<'EOF'
# Postmortem: Q3 Auth Outage

**Date:** 2025-09-14
**Duration:** 4h 12m
**Owner:** engineering

## Summary
The auth service crashed under refresh-token load after a deploy that
removed connection pooling from the JWT signing path. Customers were
unable to log in for the duration of the incident.

## Root cause
A change intended to simplify the auth path silently dropped the DB
connection pool, causing each token mint to open a new connection.
Connection limits were hit within minutes of peak traffic.

## What we changed
- Reverted the offending PR
- Added a load-test gate to the auth service deploy pipeline
- Filed ADR-003 to revisit the token rotation strategy
EOF
)"

art "engineering/adr-003-auth" "ADR-003: Token Rotation" "$(cat <<'EOF'
# ADR-003: Short-Lived Access Tokens with Rotating Refresh

**Status:** accepted
**Decision date:** 2025-09-22

## Context
The Q3 outage exposed brittleness in our long-lived token design.
Compliance has asked for tighter session controls (data retention).

## Decision
- Access tokens: 15 minutes
- Refresh tokens: 7 days, rotating on every use
- All refresh activity logged for audit
EOF
)"

art "engineering/auth-design" "Auth Design Doc v2" "$(cat <<'EOF'
# Auth Design v2

Implements ADR-003. OAuth 2.0 with PKCE for public clients,
short-lived JWTs (15 min) for service-to-service, encrypted
refresh tokens at rest, automatic rotation on every refresh.

Compliance review pending.
EOF
)"

art "engineering/onboarding" "Engineering Onboarding" "$(cat <<'EOF'
# Engineering Onboarding

Welcome. Read in this order:
1. The architecture doc
2. ADR-001 through ADR-003
3. The Q3 postmortem (so you understand why we are where we are)
4. The auth design doc

Open a PR against this file with anything you wish you'd known on day one.
EOF
)"

art "engineering/retrospective-q3" "Q3 Retrospective" "$(cat <<'EOF'
# Q3 Engineering Retrospective

Three things we learned this quarter:
1. We need pre-deploy load tests on critical paths (see postmortem)
2. ADR cadence works; we shipped 4 this quarter
3. The auth surface is now small enough to reason about
EOF
)"

echo "  edges:"
edge "engineering/adr-003-auth"      "informed-by" "engineering/postmortem-q3"
edge "engineering/auth-design"       "implements"  "engineering/adr-003-auth"
edge "engineering/retrospective-q3"  "derives"     "engineering/postmortem-q3"
edge "engineering/onboarding"        "cites"       "engineering/adr-003-auth"
edge "engineering/onboarding"        "cites"       "engineering/postmortem-q3"
echo

echo "== COMPLIANCE =="

art "compliance/data-retention" "Data Retention Policy" "$(cat <<'EOF'
# Data Retention Policy v3

User session data is retained for 90 days, after which it is purged.
Refresh tokens are encrypted at rest. Audit logs are append-only and
retained for 7 years per regulatory baseline.
EOF
)"

art "compliance/incident-runbook" "Incident Response Runbook" "$(cat <<'EOF'
# Incident Response Runbook

Triggered on customer-impacting outage > 5 minutes.
1. Page on-call lead
2. Open incident channel
3. File postmortem within 5 business days
4. Review postmortem with compliance for any reportable conditions

Recent invocation: Q3 auth outage.
EOF
)"

art "compliance/audit-q3" "Q3 Compliance Audit" "$(cat <<'EOF'
# Q3 Compliance Audit

Reviewed: data retention adherence, incident response timeliness,
provenance completeness. All three pass. One finding: the auth
design doc was updated without a compliance sign-off — process gap
to be fixed in Q4.
EOF
)"

art "compliance/auth-review" "Compliance Review: Auth Design v2" "$(cat <<'EOF'
# Compliance Review: Auth Design v2

The proposed token lifetimes meet our session-control requirement.
Refresh-token encryption at rest meets the data-protection baseline.
Approved with one condition: refresh-token rotation events must be
logged with actor, timestamp, and parent-token hash.
EOF
)"

echo "  edges:"
edge "compliance/auth-review"        "cites"       "engineering/auth-design"
edge "compliance/auth-review"        "cites"       "compliance/data-retention"
edge "compliance/incident-runbook"   "cites"       "engineering/postmortem-q3"
edge "compliance/audit-q3"           "cites"       "compliance/incident-runbook"
edge "compliance/audit-q3"           "cites"       "compliance/data-retention"
echo

echo "== SALES =="

art "sales/call-acme-q4" "Call: ACME Corp Q4" "$(cat <<'EOF'
# Customer Call: ACME Corp — Oct 14, 2025

ACME's CISO raised concerns about session lifetimes. Their internal
policy requires refresh-token rotation; our v1 didn't support it.
Mentioned we were building this. They want to be a design partner.

Action: loop in product on a beta program.
EOF
)"

art "sales/call-globex-q4" "Call: Globex Q4" "$(cat <<'EOF'
# Customer Call: Globex — Oct 28, 2025

Same theme as ACME. Globex compliance team flagged session controls
as a gating issue for procurement. They asked specifically about
rotating refresh tokens.

Action: confirmed timeline (Q1 GA), forwarded auth design doc.
EOF
)"

art "sales/playbook-auth" "Sales Playbook: Auth Story" "$(cat <<'EOF'
# Sales Playbook: The Auth Story

When a CISO asks about session controls:
- We rotate refresh tokens on every use
- Access tokens are 15 minutes
- Every refresh event is audit-logged with provenance

Reference customers: ACME (design partner), Globex (procurement-cleared).
EOF
)"

echo "  edges:"
edge "sales/playbook-auth"           "cites"       "engineering/auth-design"
edge "sales/playbook-auth"           "informed-by" "sales/call-acme-q4"
edge "sales/playbook-auth"           "informed-by" "sales/call-globex-q4"
echo

echo "== PRODUCT =="

art "product/feature-rotate-tokens" "Feature: Rotate Tokens (self-serve)" "$(cat <<'EOF'
# Feature Request: Self-Serve Token Rotation

Customers want a UI to force-rotate all refresh tokens for their
tenant on demand (e.g., after a suspected leak). Engineering has
the primitive shipped via ADR-003; we just need the surface.

Priority: P1 for Q1 2026.
EOF
)"

art "product/roadmap-q1-2026" "Roadmap Q1 2026" "$(cat <<'EOF'
# Roadmap: Q1 2026

Headline: AUTH GA + self-serve controls.

1. Rotate-tokens self-serve UI (cited by 2 customer calls)
2. Refresh-token audit log export
3. Compliance dashboard for the auth surface
EOF
)"

echo "  edges:"
edge "product/feature-rotate-tokens" "informed-by" "sales/call-acme-q4"
edge "product/feature-rotate-tokens" "informed-by" "sales/call-globex-q4"
edge "product/roadmap-q1-2026"       "informed-by" "product/feature-rotate-tokens"
echo

echo "== LEGAL =="

art "legal/msa-template-v3" "MSA Template v3" "$(cat <<'EOF'
# MSA Template v3

Adds a session-controls clause referencing our compliance regime.
Supersedes v2 (which had no session-controls language and is
deprecated for new contracts).
EOF
)"

art "legal/msa-template-v2" "MSA Template v2 (deprecated)" "$(cat <<'EOF'
# MSA Template v2 — DEPRECATED

Do not use for new contracts. Lacks session-controls clause.
Superseded by v3 on 2025-11-04.
EOF
)"

art "legal/contract-acme" "Contract: ACME Corp (signed)" "$(cat <<'EOF'
# Master Services Agreement: ACME Corp

Signed 2025-11-15. Derived from MSA Template v3 with a custom
schedule for the design-partner discount.
EOF
)"

echo "  edges:"
edge "legal/msa-template-v3"         "supersedes"  "legal/msa-template-v2"
edge "legal/msa-template-v3"         "cites"       "compliance/data-retention"
edge "legal/contract-acme"           "derives"     "legal/msa-template-v3"
echo

echo "== HR =="

art "hr/handbook" "Employee Handbook" "$(cat <<'EOF'
# Employee Handbook

What every new hire needs in their first week. Points to function-
specific onboarding (engineering, sales, etc.) and to the company
operating principles.
EOF
)"

echo "  edges:"
edge "hr/handbook"                   "cites"       "engineering/onboarding"
echo

echo "== EXEC =="

art "exec/board-memo-q4" "Board Memo: Q4" "$(cat <<'EOF'
# Q4 Board Memo

Three things to know:

1. The Q3 auth outage drove a structural improvement (ADR-003) that
   is now a sales advantage. Two enterprise customers cited the new
   token-rotation design as a deciding factor.

2. Compliance Q3 audit passed; one finding closed in Q4.

3. Q1 2026 roadmap centers on self-serve auth controls — the feature
   most-requested by enterprise prospects.
EOF
)"

art "exec/all-hands-q4" "All-Hands Deck: Q4" "$(cat <<'EOF'
# Q4 All-Hands

What we learned: a hard outage produced a durable advantage.
Where we're going: Q1 2026 doubles down on the auth surface.
EOF
)"

echo "  edges:"
edge "exec/board-memo-q4"            "cites"       "engineering/postmortem-q3"
edge "exec/board-memo-q4"            "cites"       "engineering/adr-003-auth"
edge "exec/board-memo-q4"            "cites"       "sales/call-acme-q4"
edge "exec/board-memo-q4"            "cites"       "sales/call-globex-q4"
edge "exec/board-memo-q4"            "cites"       "compliance/audit-q3"
edge "exec/board-memo-q4"            "cites"       "product/roadmap-q1-2026"
edge "exec/all-hands-q4"             "cites"       "exec/board-memo-q4"
echo

echo "done."
echo
echo "open the desktop UI to see the org take shape:"
echo "  http://localhost:${PORT}"
echo
echo "click any artifact to see its content, version, and edges."
echo "the Q3 postmortem is the root that nearly everything traces back to."

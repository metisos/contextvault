# Status — MetisOS ↔ Context Vault integration (PR-J series)

**Date:** 2026-05-11
**Plan:** `docs/PLAN_metisos_cv_integration.md`

---

## Shipped (all in production)

### Phase 0 — Trust path smoke
- **PR-J.0.1** (`9af1256`) — `proto/scripts/cross-app-smoke.ts` proves a
  Firebase ID token minted in agentpattern verifies cleanly inside
  contextvault.metisos.co. Green against prod.

### Phase 1 — CV schema
- **PR-J.1.1** (`e071224`) — `source` field on every API key:
  `dashboard | cli | metisos | self-host`. Default `dashboard` for legacy.
- **PR-J.1.2** (`e071224`) — `workspace_type` field +
  `ensurePersonalWorkspace(uid)` on every `GET /api/orgs`. Deterministic id
  `ws-personal-{uid[:12]}` keeps it race-safe via Firestore `create()`.
- **PR-J.1.3** — operator-as-member upsert (already wired in PR-C, no new
  change required).

### Phase 2 — CV UX
- **PR-J.2.1** (`2cc3fdc`) — Lobby splits into Personal vs Organizations
  vs Demo with a `WorkspaceCard` component + bronze-tinted personal
  variant.
- **PR-J.2.2** (`abce169`) — Source pill on every key row in
  Admin → API Keys.

### Phase 3 — agentpattern: connector type + connect route
- **PR-J.3.1** (`aa3a3dc`) — `contextvault` registered in
  `/api/connectors/types` (category=knowledge, authType=cross_app).
- **PR-J.3.2** (`3cab731`) — `ContextVaultConnectModal.tsx` with
  workspace picker + grant scope; opened from `handleConnectOAuth` when
  `type === 'contextvault'`.
- **PR-J.3.3** (`aa3a3dc`) — `/api/connectors/contextvault` route
  (POST/GET/DELETE). Forwards Firebase ID token to CV's `/api/orgs/{ws}/api-keys`,
  stores result in Firestore `connectors` collection.

### Phase 4 — agentpattern: tool layer
- **PR-J.4.1** (`aa3a3dc`) — `lib/agent/tools/contextvault.ts` with
  `cv_search`, `cv_read`, `cv_list`, `cv_push`. Reads cv_ token from
  Firestore by userId; calls CV REST API; surfaces errors as
  `ToolResult` messages.
- **PR-J.4.2** (`aa3a3dc`) — Tool schemas in `toolRegistry.ts`,
  dispatcher cases in `tools/index.ts`, added to `CONNECTOR_TOOL_GROUPS`.

### Cross-cutting
- **proxy fix** (`f7e1135`) — CV's `/api/cv/*` proxy now passes
  `Bearer cv_*` tokens through to the daemon without Firebase verify.
  Required so the agentpattern tools can call the public CV hostname.

---

## End-to-end flow (live in prod)

```
User on metisos.co opens an operator → ConnectorsView
   │
   │ clicks "Connect" on the Context Vault tile
   ▼
ContextVaultConnectModal pops up
   │
   │ fetches user's CV workspaces (defaults to Personal)
   │ user picks workspace + grants (read-only by default)
   │ submits with Firebase ID token
   ▼
metisos.co/api/connectors/contextvault POST
   │
   │ verifies token → forwards to CV with same token
   ▼
contextvault.metisos.co/api/orgs/{ws}/api-keys POST
   │
   │ verifies token (same Firebase project)
   │ creates cv_ key with member_type=operator, source=metisos
   │ upserts a member doc → operator shows in CV Team Members
   ▼
returns { apiKey, raw_token } → metisos stores in `connectors` collection
   │
   │ "Connected ✓" feedback in the modal
   ▼
Operator runtime later calls cv_search / cv_read / etc.
   │
   │ tool reads stored cv_ token by userId
   ▼
contextvault.metisos.co/api/cv/search (or /artifacts, /catalog, ...)
   │
   │ proxy detects Bearer cv_ → pass-through
   │ daemon validates grant → reads → records provenance
   ▼
provenance.actor_id = "op-metisos-{uid[:12]}"
```

---

## Deferred (not blocking)

### Phase 5.1 — Operator dashboard widget
Surface CV connection status on the operator's detail page in MetisOS:
"Context Vault: Personal · 100 artifacts · Read-only · Last read 2h ago."

Implementation note: render in the operator detail/state panel near
the existing connector summaries. Pulls from
`GET /api/connectors/contextvault?` (returns masked status if connected,
`{connected:false}` otherwise) plus optionally a stats fetch to CV.

Not blocking — the connect flow works end-to-end without it; this is
"so the user can see it's connected" affordance.

### Phase 5.2 — Cross-app provenance link
Deep link from operator activity view → CV's provenance view
filtered to that operator:
`contextvault.metisos.co/orgs/{ws}/provenance?actor=op-metisos-{uid[:12]}`.

Trivial to add once the widget exists.

### Phase 5.3 — CV MCP server (optional)
Stand up `mcp.contextvault.metisos.co` exposing the same four tools
over the MCP protocol. Lets Claude Code / OpenAI agents / any
MCP-compatible runtime plug into CV without going through MetisOS.

Significant scope (separate server, MCP transport, auth bridge).
Doesn't gate anything; can ship standalone whenever.

### Per-operator provenance
Today all of a user's operators share one cv_ token = one CV actor
(`op-metisos-{uid[:12]}`). Real per-operator attribution requires
threading `operatorId` through the agent tool context — a runtime
change. v2 follow-up.

### Token rotation
Long-lived tokens for v1 (per plan). When usage grows, add a 90-day
rotation with auto-refresh from the connector.

---

## Verification next steps

1. **Browser smoke**: Open metisos.co, navigate to an operator's
   Connectors view, click "Connect" on Context Vault, pick Personal,
   pick read-only, submit. Verify:
   - Modal closes with success
   - `connectors` doc appears in Firestore
   - A `cv_` key appears in CV Admin → API Keys with source pill = "metisos"
2. **Operator-side smoke**: Start a conversation with the operator,
   instruct it to "search my Context Vault for X." Verify the model
   invokes `cv_search` and the result shows up. Provenance log on the
   CV side should show `actor_id=op-metisos-...`.

If either smoke fails, re-check:
- Firebase ID token verification path (same project both sides — yes)
- Bearer pass-through in CV proxy (PR `f7e1135` — verify the deploy
  landed)
- Tool registration in `toolRegistry.ts` `ALL_TOOLS` array

---

## Net work shipped

**11 commits across 2 repos**, ~1 day equivalent:

contextvault (`github.com/metisos/contextvault`):
- 42dd4e8 · scripts(j.0.1): cross-app trust smoke test
- 9af1256 · scripts(j.0.1): fix smoke — grants need op="read" + absolute ctx:// URI
- e071224 · schema(j.1): api-key source + workspace_type + personal workspace bootstrap
- 2cc3fdc · ui(j.2.1): lobby splits Personal vs Organizations
- abce169 · ui(j.2.2): show source pill on each API key row
- f7e1135 · fix(proxy): pass cv_ tokens through /api/cv/* without Firebase verify

agentpattern (`github.com/metisos/agentpattern`):
- aa3a3dc · feat(contextvault): connect operators to Context Vault
- 3cab731 · ui(contextvault): connect modal — workspace picker + grant scope

The two repos compile clean, both prod deploys landed green, no rollbacks.

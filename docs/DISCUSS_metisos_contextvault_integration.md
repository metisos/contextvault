# Discussion — Connecting Context Vault to MetisOS Operators

**Status:** Exploration / pre-plan
**Owner:** Christian
**Date:** 2026-05-11

---

## What we already have on each side

### MetisOS (agentpattern)
- `digital_operators` Firestore collection — operator config, owner, workspace,
  VM IP/status
- Each operator runs a **Digital Operator VM** with FastAPI agent core on
  port 8080 — skills + memory + workspace files
- A **Connector** model with Firestore-stored configs per operator. Existing
  connectors (gmail, github, slack, notion, telegram, twilio, calendly, etc.)
- `ConnectorsView.tsx` + `ConnectorConfigModal.tsx` — the UI that already
  reads from `/api/connectors/types`
- A tool registry in `lib/agent/tools/` (`arcade.ts`, `code.ts`, `web.ts`,
  `documents.ts`, `telegram.ts`, etc.) that the operator's runtime composes
  into its tool list
- Shared Firebase project (`cedar-fragment-408805`) with Context Vault
- Shared `workspace_id` semantics with Context Vault

### Context Vault
- `cv_` prefixed API keys, per-actor, with grants (`r:**`, `w:engineering/**`)
- An "agent" actor type AND an "operator" actor type — already split in the
  data model per the brand difference (memory note: agents=stateless,
  operators=stateful)
- Per-workspace member model — owners + invited members
- The daemon's existing endpoints: `/api/orgs/[orgId]/api-keys` (POST creates,
  GET lists, DELETE revokes)
- SSE change-subscription API
- A demo workspace (`ws-demo-acme`, Helios Robotics) that's public-readable

**Punch line:** both apps already share Firebase identity and workspace IDs.
The integration isn't an OAuth handshake — it's an
**already-authenticated-user-grants-themselves-a-key** flow. Way simpler.

---

## What "connecting" actually means (user mental model)

A user in MetisOS, looking at their operator "Atlas," wants to say:
*"Atlas, you can read from my Context Vault — specifically Engineering and
Product. And you can push your weekly digests to /product/summaries/."*

The user is granting their own operator scoped access to their own vault.
The token plumbing should be invisible.

After the connect step, Atlas should be able to:
- **Search** the vault by keyword
- **Read** an artifact by URI
- **Subscribe** to changes (so it knows when a doc updates)
- **Push** an artifact it produced (gated by the granted write scope)
- Have its activity attributed in CV's provenance log as `actor_id=op-atlas`

---

## Integration pattern — Context Vault as a Connector

Context Vault slots cleanly into the existing connector framework. No new
machinery needed on the MetisOS side; we just add a new connector type +
a new tool file. Mirrors what already works for gmail/github/notion.

```
ConnectorsView  →  "Knowledge" category (new)
                     ├─ Context Vault   ← new
                     └─ Notion          (already exists)
```

### The "connect" flow

```
[MetisOS UI]
  user clicks "Connect Context Vault" on operator Atlas
       ▼
[MetisOS /api/connectors/contextvault/connect]
  POST with operator_id, requested grants, workspace_id (= shared)
       │
       │   uses user's Firebase ID token to call CV
       ▼
[CV /api/orgs/{ws}/api-keys]
  verifies Firebase token → user is workspace owner →
  creates cv_xxx with grants, actor_id="op-atlas", agent_type="operator",
  source="metisos"
       │
       │   returns { key, prefix, scope } — full token shown ONCE
       ▼
[MetisOS] stores token on connector config (Firestore, encrypted at rest)
          stores reference {prefix, scope} for the UI (never the token)
```

No OAuth callback needed because the user is already authenticated to both
apps via the same Firebase session. The act of clicking "Connect" in
MetisOS is the consent.

### The "use" flow

```
[Operator runtime, mid-conversation]
  Atlas decides it needs context →
       ▼
[Operator VM calls cv_search tool]
  tool reads stored cv_xxx token from connector config →
       ▼
[CV daemon, REST API]
  Authorization: Bearer cv_xxx → verify → look up actor → apply grants →
  return matching artifacts
       │
       │   provenance recorded: actor=op-atlas read artifact=X
       ▼
[Atlas gets context, continues reasoning]
```

The operator's reasoning loop never touches the token directly — it just
calls a tool. The tool layer handles the auth.

---

## Concrete deliverables

### On the Context Vault side

**CV.1 — Accept Firebase ID tokens for cross-app calls**
Today the API-key creation endpoint accepts session cookies for the dashboard.
We add ID-token Bearer auth (already half-supported via the existing Firebase
Admin verify path) so MetisOS's server can call us as the user.

**CV.2 — `source` field on API keys**
Stamp keys with `source: "metisos" | "cli" | "dashboard" | "self-host"`.
Lets a user see in the CV admin: "These 3 keys were issued by MetisOS."
Tiny schema add.

**CV.3 — "Connected apps" view in CV admin**
A new tab under Admin showing rows grouped by source, with "revoke all from
MetisOS" if needed. Mostly a re-skin of the existing API Keys tab.

**CV.4 — Optional: CV MCP server**
A separate, smaller piece: expose `cv_search`/`cv_read`/`cv_push` as an
MCP server at `mcp.contextvault.metisos.co`. Then *any* MCP-compatible
runtime can plug in — not just our operators. Nice for the OSS story.
Not blocking the MetisOS integration.

### On the MetisOS / agentpattern side

**MOS.1 — Add `contextvault` connector type**
Add to `/api/connectors/types` (the static list and the VM-derived list).
Category: new "Knowledge" or fold under "Developer". Icon: the cv tile.

**MOS.2 — Connect flow**
- A small modal: pick grants (read-only / read + write) and dept scope
- POST to `/api/connectors/contextvault/connect` (new route)
- That route calls CV's API key endpoint and stores the result

**MOS.3 — `lib/agent/tools/contextvault.ts`**
Five tools wired into the operator's tool registry:
- `cv_search(query, dept?, limit?)`
- `cv_read(uri)`
- `cv_list(path)`
- `cv_push(uri, content, links?)`
- `cv_subscribe(pattern, on_change)`  — optional, for autonomous operators

**MOS.4 — Operator dashboard widget**
On an operator's detail page, show "Context Vault: connected to Helios
Robotics · 100 artifacts available · Atlas read 12 this week."

**MOS.5 — Token storage**
Reuse the existing connector secret-storage pattern. The token never
leaves Firestore + the operator's VM environment.

### Shared / cross-cutting

**X.1 — Identity bridge documented**
A short doc in both repos explaining: same Firebase project, same
workspace_id, how cross-app trust works. Mostly to make future contributors
not invent a new auth scheme.

**X.2 — Provenance read-through**
The CV provenance feed should be reachable from the MetisOS operator's
"Activity" view (deep link or embedded). Optional but a nice unified-feel
touch.

---

## Phasing

### Phase 0 — Verify trust path works
Smoke-test that a Firebase ID token minted in MetisOS verifies in
CV's `/api/orgs/[id]/api-keys` endpoint as the same user. (Should already
work because both use the same Admin SDK + project. Worth confirming
before building UI on top.)

### Phase 1 — Plumbing (CV + MetisOS backends)
- CV.1, CV.2 — backend changes on the CV side
- MOS.1 — connector type registration
- MOS.2 — the connect API route (no UI yet, callable from a curl)

### Phase 2 — Tools surface
- MOS.3 — tool definitions
- Wire into one operator (Atlas?), test end-to-end with a real Firebase user

### Phase 3 — UI on both sides
- MOS.4 — operator dashboard widget
- CV.3 — connected apps tab in CV admin

### Phase 4 — Optional unlocks
- CV.4 — CV as MCP server (independent value, doesn't gate the rest)
- X.2 — cross-app provenance link-through

---

## Open design questions

1. **Operator actor model in CV.** When MetisOS connects an operator, should
   it create a CV "operator" actor (stateful, named) or a CV "agent" actor
   (stateless, key-only)? Memory says agents=stateless / operators=stateful
   and the schema already distinguishes them — so the answer is **operator**.
   But it means the connect flow also adds the operator to the workspace's
   `members` collection as `member_type: operator`, not just an API key.
   Bigger schema impact than I first thought; worth confirming.

2. **Grant defaults.** What's the safest defaults — read-only on everything,
   or scoped by dept? My instinct: read-only on `**` by default, prompt for
   write scope explicitly. Users can always tighten later.

3. **One operator → many vaults?** If the user has multiple CV workspaces,
   does an operator get connected to one specific workspace, or can it span?
   For v1: one operator → one workspace. Multi-workspace later if needed.

4. **The "personal" CV vs the "workspace" CV.** MetisOS connectors today
   distinguish "personal" vs "workspace" ownership. CV doesn't have a notion
   of personal context yet. Reasonable v1: skip the distinction — every CV
   workspace is the operator's "place to read/write." Revisit when CV grows
   a personal namespace.

5. **What does CV gain from this beyond the user-facing feature?**
   - Operator activity becomes a signal — "your Atlas operator reads
     `engineering/architecture/*` daily" → CV can surface those docs
   - Multi-operator coordination through CV — Atlas writes a digest,
     Helios reads it on the next run. Vault as the substrate.
   - Strong network effect: as a user gets more operators, CV becomes
     more valuable (each operator deposits + reads context)

---

## Why this works without inventing anything new

- Auth: Firebase ID tokens, already wired both ways
- Identity: shared workspace_id, already established
- Connector pattern: already exists in MetisOS, just adding one entry
- API keys: already exist in CV, just adding a `source` field
- Tool layer: already in MetisOS, adding one file
- UI patterns: already in MetisOS Connectors, just one more tile

The integration is roughly **one weekend of work** if I'm being honest with
myself, because the substrate is so well-aligned. The interesting questions
are the design ones above (operator-as-member, grant defaults), not the
plumbing.

---

## Suggested next step

Pick a position on the five open questions, then I'll write the
implementation plan (PR-J series, similar to the existing PR-B/C/D rhythm).

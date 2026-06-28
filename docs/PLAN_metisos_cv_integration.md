# Plan — MetisOS ↔ Context Vault Integration (PR-J series)

**Status:** Draft, awaiting sign-off
**Owner:** Christian
**Date:** 2026-05-11
**Predecessor:** `docs/DISCUSS_metisos_contextvault_integration.md` (design exploration, settled)

---

## Settled design decisions

From the discussion doc, the user signed off on:

1. **Operators become first-class CV actors** (member_type: operator, not
   just an API key). Schema impact: connect flow adds row to the workspace's
   `members` collection.
2. **Default grants: read-only on `**`.** User can change in the modal —
   adding write scope, narrowing to a dept, etc.
3. **One operator → one CV workspace** for v1.
4. **CV grows a personal-workspace concept** — every user gets a personal
   vault on signup; org workspaces remain for shared/multi-user. Same data
   model; UX surfaces them separately.
5. **CV MCP server** ships as Phase 5 / optional unlock — gives any
   MCP-compatible agent (Claude Code, OpenAI agents, etc.) a path in.

---

## Architecture summary

```
MetisOS user → opens operator Atlas → "Connect Context Vault"
                                                │
                                                ▼
              picks: Personal or Helios (workspace) + grants (r/w on path)
                                                │
                                                ▼
              MetisOS backend → CV /api/orgs/{ws}/api-keys (Bearer Firebase ID)
                                                │
                                                ▼
              CV creates: api-key (source=metisos) + member (operator)
                                                │
                                                ▼
              MetisOS stores key on operator config (Firestore, encrypted)
                                                │
                                                ▼
              Operator runtime gets cv_search/cv_read/cv_push/cv_list tools
              Each call attributed in CV provenance as actor=op-atlas
```

Trust model: shared Firebase project → no OAuth — the click is the consent.

---

## Phasing

Six phases. Phase 0 is a 10-minute smoke. Phases 1–2 are CV-only and can
ship without MetisOS knowing. Phases 3–4 are the integration itself.
Phase 5 is polish + MCP.

---

### Phase 0 — Smoke-test the trust path *(1 PR, ~30 min)*

Confirm a Firebase ID token minted in agentpattern verifies cleanly inside
CV's existing `verifyIdToken` middleware. Both apps use the same Firebase
project; this should Just Work, but worth confirming before we wire UI to
the assumption.

- **PR-J.0.1** — Add a `scripts/cross-app-smoke.ts` to CV that takes a
  Firebase ID token via env and hits `/api/orgs/[ws]/api-keys` to verify
  + create + delete a test key. Document in the script how to mint the
  token from an agentpattern dev session.

If this fails, the whole plan needs to revisit auth before going further.

---

### Phase 1 — CV schema: source + workspace_type + operator members *(3 PRs)*

The schema layer for the integration. CV-only changes, no MetisOS surface
yet, no UI changes yet.

- **PR-J.1.1** — `source` field on API keys
  - Add `source: "dashboard" | "cli" | "metisos" | "self-host"` to the
    `apiKeys` doc shape
  - Default to `dashboard` for keys created via the existing CV UI
  - Backfill existing keys (one-shot script) with the correct source
    inferred from the key prefix / creation path

- **PR-J.1.2** — `workspace_type` + personal-workspace bootstrap
  - Add `workspace_type: "personal" | "organization"` to the `workspaces`
    doc shape
  - On user sign-up: auto-create a `personal` workspace named "Personal"
    with the user as sole member, role=owner
  - Migration script: mark each existing user's first non-demo workspace
    as `personal`, the rest as `organization`
  - Members collection unchanged — personal workspaces just have one
    member (the owner); no invite flow exposed in UI for personal

- **PR-J.1.3** — Operator actor type on key creation
  - Extend `POST /api/orgs/[ws]/api-keys` to accept
    `actor_type: "agent" | "operator"`, defaulting to `agent`
  - When `actor_type=operator`, ALSO upsert a member doc with
    `member_type: operator`, `member_id: op-{name}`, role=member
  - Reuses the existing member machinery — operators show up in the
    Team Members view alongside humans + agents

### Phase 2 — CV UX for personal workspaces + connections *(2 PRs)*

User-visible CV changes that don't yet involve MetisOS.

- **PR-J.2.1** — Lobby splits Personal vs Organizations
  - Restructure the editorial lobby: top section "Your personal vault"
    (single card, opens straight in), then "Organizations" (existing
    workspace grid), then "Try Context Vault" (demo)
  - Personal workspace card uses a slightly different glyph + label
    treatment to read as "you" not "a team"

- **PR-J.2.2** — Admin → Connections tab
  - New tab in the dashboard admin view: "Connected apps"
  - Lists API keys grouped by source: MetisOS · CLI · Self-host
  - Shows last-used timestamp, total reads + writes, scope summary
  - "Revoke all from MetisOS" bulk action
  - Lives next to the existing API Keys + Members tabs

### Phase 3 — MetisOS connector type + connect API *(3 PRs)*

The agentpattern-side wiring. Touches `app/api/connectors`, `components`,
and Firestore connector configs.

- **PR-J.3.1** — Register `contextvault` connector type
  - Add to `/api/connectors/types/route.ts` static list:
    `{ id: 'contextvault', name: 'Context Vault', description: 'Read
    and write to your typed context graph; provenance attributed
    automatically.', category: 'knowledge' }`
  - Add a new "Knowledge" category to `ConnectorsView.tsx`'s
    `CONNECTOR_CATEGORIES`
  - Icon: the cv tile (port the Logo component or render a small SVG)

- **PR-J.3.2** — Connect modal
  - On click "Connect," open a modal:
    - Workspace picker (Personal / org list — fetched from CV
      `/api/orgs` via Bearer Firebase token)
    - Grant scope: radio for "Read-only" (default, `r:**`) vs "Read +
      write" (adds `w:**` or scoped path)
    - Optional path narrow: "Restrict to dept" with a dropdown
  - Submit triggers PR-J.3.3 below

- **PR-J.3.3** — Backend connect route
  - New route `/api/connectors/contextvault/connect` (POST)
  - Body: `{ operator_id, workspace_id, grants, label? }`
  - Server takes the user's Firebase ID token, posts to CV's
    `/api/orgs/{workspace_id}/api-keys` with that token as Bearer,
    `actor_type: operator`, `actor_id: op-{operator_id}`, `source: metisos`
  - On success, stores `{ token, prefix, scope, cv_workspace_id }` in
    the connector secret store (encrypted at rest, same pattern as gmail
    OAuth tokens)
  - Returns `{ status: 'connected', summary: {...} }`

### Phase 4 — Tool layer + operator runtime *(2 PRs)*

The actual usage path: how the operator's reasoning loop reaches CV.

- **PR-J.4.1** — `lib/agent/tools/contextvault.ts`
  Four tools, each a thin wrapper over the CV REST API using the stored
  Bearer token:
  ```ts
  cv_search({ query, dept?, limit? })   // GET /api/cv/search
  cv_read({ uri })                      // GET /api/cv/artifacts/{uri}
  cv_list({ path })                     // GET /api/cv/catalog?prefix=
  cv_push({ uri, content, links? })     // POST /api/cv/artifacts
  ```
  Schemas defined as JSON Schema for the tool registry, descriptions
  written to read naturally in a tool list.

- **PR-J.4.2** — Wire into tool registry + smoke test
  - Register in `lib/agent/toolRegistry.ts` so any operator with a
    `contextvault` connector gets the four tools
  - Tools resolve their config from the operator's connector store at
    invoke time
  - End-to-end smoke: connect Atlas to the user's personal vault,
    instruct Atlas to "find docs about the new architecture, then
    summarize" — verify it calls `cv_search` + `cv_read` and that the
    CV provenance log records `actor=op-atlas`

### Phase 5 — Polish + optional unlocks *(3 PRs, last one is optional)*

- **PR-J.5.1** — Operator dashboard widget
  - On the MetisOS operator detail page, a card showing:
    "Context Vault: Personal · 100 artifacts · Read-only · 12 reads
    this week" with a "Manage" link back to the connector config
  - Pulls stats from CV via the stored token

- **PR-J.5.2** — Cross-app provenance link
  - In MetisOS operator activity view, a "View in Context Vault" deep
    link to `contextvault.metisos.co/orgs/{ws}/provenance?actor=op-{id}`
    pre-filtered to that operator

- **PR-J.5.3** — *(optional)* CV MCP server
  - Stand up `mcp.contextvault.metisos.co` (or just an endpoint on the
    existing daemon) exposing `cv_search`, `cv_read`, `cv_list`, `cv_push`
    as MCP tools
  - Same Bearer auth as the REST API
  - Open the door for Claude Code, OpenAI agent runtimes, etc., to
    consume CV without going through MetisOS
  - Doesn't gate any of the prior phases; can ship anytime

---

## Out of scope (deliberately)

- **Personal CV ↔ Org CV data sync.** Personal and org workspaces stay
  independent. Same identity, separate content. We can revisit if real
  users ask for it.
- **Multi-vault operators** (one operator connected to many CV workspaces).
  v1 is one connection per operator. Easy to extend the connector config
  to a list later if needed.
- **Inviting MetisOS operators into CV from the CV side.** The flow is
  one-way: MetisOS → CV grants. CV users don't reach into agentpattern.
  We *could* surface "operators with access" from CV's Members tab — and
  the data's already there since operators are full members — but a
  dedicated invite-from-CV path is later.
- **Operator → Operator handoffs via CV.** Two operators writing to and
  reading from the same vault is *implicitly* supported as soon as
  Phase 4 ships. A first-class "handoff" abstraction is a separate
  product feature.

---

## Open questions still to settle

1. **Where does CV's API-key creation live?** Currently `POST /api/orgs/[id]/api-keys`
   uses a session cookie. We need to accept either session cookie OR
   `Authorization: Bearer <firebase-id-token>` so MetisOS's backend can
   call it. Confirm we want both, vs. a new endpoint for cross-app use.
   *Recommendation:* both — Bearer is additive, doesn't break the dashboard.

2. **Token storage on the MetisOS side.** The connector secret store
   today is plaintext-in-Firestore (per a quick read of the codebase).
   For `cv_` tokens we probably want at-rest encryption — they grant
   read/write to the user's whole vault. *Recommendation:* encrypt via
   Firebase KMS or a per-workspace key. Adds a small task to Phase 3.

3. **Sign-up trigger for personal workspace.** Two paths:
   - Server-side on Firebase Auth user create webhook (clean, runs once)
   - Client-side on first sign-in if no personal workspace exists (simple,
     but multiple-tab race)
   *Recommendation:* server-side via Firebase Auth trigger.

4. **Token rotation.** Today `cv_` tokens are long-lived. Should the
   MetisOS-issued ones rotate (e.g., 90 days), with an auto-refresh
   from the connector? *Recommendation:* defer to a follow-up; ship
   long-lived for v1, add rotation when there's a real user signal.

5. **Naming conflict.** MetisOS already calls things "connectors"; CV
   would call them "connected apps." Worth aligning vocabulary. The user
   reads "Connect Context Vault" in MetisOS, then sees "MetisOS" in CV's
   Admin tab — slightly asymmetric. *Recommendation:* CV uses "Connected
   apps" in the admin tab; "MetisOS" appears as a row, not as a section
   title. Lives well enough.

---

## Recommended sequencing

Phases 0 → 1 → 2 can all land on CV first, independently of MetisOS
work. That clears the schema, ships personal workspaces (a standalone
feature that users will appreciate even without operators), and
delivers the Admin → Connections tab as scaffolding.

Phases 3 → 4 then go in agentpattern. Once 3 is in, the connect flow
works end-to-end via curl/postman. Phase 4 makes it useful to a live
operator.

Phase 5 is independent and can interleave once the rest is green.

Estimated work, if I'm being honest with my schedule:
- Phase 0: 30 minutes
- Phase 1: half a day (mostly the workspace_type migration)
- Phase 2: half a day (UX work in the lobby)
- Phase 3: half a day
- Phase 4: half a day
- Phase 5.1 + 5.2: a couple hours
- Phase 5.3 (MCP): one focused day

Total: roughly **2–3 focused days** for the core integration, plus the
MCP day if we want it.

---

## Sign-off needed on

- [ ] Phase ordering (CV first, then MetisOS, MCP last)
- [ ] Personal workspace bootstrap via server-side Firebase Auth trigger
- [ ] Both session-cookie + Bearer-ID-token auth on the API-keys endpoint
- [ ] Encrypted-at-rest for cv_ tokens on the MetisOS side from day one
- [ ] Naming convention ("Connect Context Vault" on MetisOS, "Connected
      apps · MetisOS" in CV's admin tab)
- [ ] Token rotation deferred to a follow-up (long-lived for v1)

Once these are settled, I'll start Phase 0 — the trust smoke test.

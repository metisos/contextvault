# Context Vault — Operator Connection

> How a Digital Operator in MetisOS connects to one or more Context Vault workspaces, and what shows up on the CV side as a result.

## TL;DR

When a user clicks **Connect** on the Context Vault tile in MetisOS:

1. Their Firebase ID token is forwarded to CV (shared `metisos-prod` project — no third-party OAuth).
2. For each selected workspace, CV mints a scoped `cv_xxx` api-key with `actor_id = {operatorId}` and `display_name = {operatorName}`.
3. The operator is **registered as a workspace member** in CV under its real name, alongside human members.
4. Every subsequent read/write the operator makes is **attributed to that operator's id in CV provenance** — searchable, exportable, auditable.

Stored in `connectors/{uid}__contextvault.config.workspaces[]` on the MetisOS side; each entry holds its own `cv_xxx` token, `operator_id`, and `operator_name`.

## Trust model

Both apps (MetisOS at `metisos.co` and Context Vault at `contextvault.metisos.co`) live in the same Firebase project — `metisos-prod`. A Firebase ID token minted by the Web SDK on either domain verifies cleanly against that project from the other side's Admin SDK.

**Implication:** the Connect click in MetisOS IS the user's consent for CV access. No OAuth redirect, no third-party token exchange. The user is already authenticated to MetisOS; we forward that same proof to CV.

This is captured server-side in `app/api/connectors/contextvault/route.ts` (agentpattern):
```ts
// User's ID token, already verified locally
let me = await verifyIdToken(token);
// …
// Forward the same token to CV — it verifies against the same Firebase project
await fetch(`${CV_API_BASE}/api/orgs/${ws}/api-keys`, {
  headers: { Authorization: `Bearer ${idToken}` },
  // …
});
```

## What's an operator's identity, exactly?

Every Digital Operator has:
- **`operatorId`** — `op-{ts36}-{rnd6}` (e.g. `op-mz4kf2-a8xs9p`). Generated at creation time, immutable. Already valid as a CV `actor_id` (matches CV's `^[a-z0-9][a-z0-9_-]{1,63}$` regex — no transformation needed).
- **`name`** — a human-given label (e.g. "Titan", "Athena"). Can be renamed; we never bake this into the actor id.

When we mint a CV api-key:
- `actor_id = operatorId` — stable across renames, so provenance never loses continuity.
- `display_name = operatorName` — flows through CV's `upsertMember` to the workspace's `members/{actor_id}` doc, so the operator appears in **Team Members** under its real name.

(Earlier shape was `op-metisos-{uid:0..12}` — a single shared actor across all of a user's operators. That's been replaced with per-operator identity in this design.)

## The connect flow, step by step

### 1. User clicks **Context Vault** in Connectors view (`agentpattern/components/ConnectorsView.tsx`)
`handleConnect` checks `authType`. CV is `cross_app`, so the click routes to `onConnect('contextvault', ownership)` (not the generic credentials modal).

### 2. App.tsx opens the dedicated modal
```ts
if (type === 'contextvault') {
  setContextVaultModalOpen(true);
  return;
}
```
The modal receives `operatorId` + `operatorName` as props — pulled from `operatorData` in App state.

### 3. Modal fetches the workspace list (`ContextVaultConnectModal.tsx`)
Calls `/api/connectors/contextvault/workspaces`, which proxies to CV's `GET /api/orgs`. Returns every workspace the user is a member of (owner OR invited), with role tags. Demos are filtered.

The user sees:
```
Workspaces (2 selected)
[x] Personal              personal
[x] Helios Robotics       owner
[ ] Acme Corp             member
```
Personal is pre-checked. Multi-select via checkboxes. Below: a single read-only / read-write radio that applies to all checked workspaces (per-workspace scopes is a v2 follow-up).

### 4. POST `/api/connectors/contextvault`
Body:
```json
{
  "cv_workspace_ids": ["ws-personal-abc…", "ws-helios-…"],
  "operator_id": "op-mz4kf2-a8xs9p",
  "operator_name": "Titan",
  "grants": "read-only"
}
```
The endpoint validates both `operator_id` and `operator_name` are present (rejects with 400 if missing — every DO has a name).

### 5. Mint, in parallel
```ts
await Promise.allSettled(
  wsIds.map(wsId => mintCvKey(idToken, {
    workspace_id: wsId,
    actor_id: operatorId,   // ← operator's own id
    grants,
    label: operatorName,    // ← operator's name
  }))
);
```
**Fail-the-whole-call** on any single mint error — no half-connected state for the user to clean up. The failing workspace is named in the error response.

### 6. Each mint, CV-side (`/root/filetesting/proto/web/app/api/orgs/[orgId]/api-keys/route.ts`)

For each call to `POST /api/orgs/{ws}/api-keys`:

a) **API-key creation** (`lib/api-keys.ts → createApiKey`): generates a 32-byte `cv_xxx` token, stores SHA-256 hash in Firestore's `apiKeys` subcollection with `actor_id`, `member_type: 'operator'`, `source: 'metisos'`, and the declared grants.

b) **Member registration** (`lib/members.ts → upsertMember`):
```ts
await upsertMember(orgId, {
  memberId: actorId,           // = operatorId
  member_type: 'operator',
  role: 'member',
  display_name: name,          // = operatorName, from the api-key name field
  added_by: me.uid,
  api_key_id: apiKey.id,
});
```
**This is what makes the operator show up in CV's Team Members view.** Same UI surface as humans; different `member_type` lets the UI render the operator icon.

c) **Returns** the raw `cv_xxx` token to agentpattern (exactly once — CV stores only the hash going forward).

### 7. agentpattern stores the per-workspace entries
```ts
config: {
  connected_by: uid,
  workspaces: [
    {
      cv_workspace_id, cv_workspace_name?,
      token,           // raw cv_xxx
      prefix,          // first 12 chars for masked display
      cv_api_key_id,   // CV-side id for revoke
      scope_summary,   // "Read-only · entire workspace"
      connected_at,
      operator_id,     // = operatorId
      operator_name,   // = operatorName at time of connect
    },
    // … one per workspace
  ]
}
```
Doc keyed by `connectors/{uid}__contextvault`. The raw token never leaves the server.

## Provenance: every read/write attributed to the operator

When the operator calls a tool (e.g. `cv_search`):

1. The tool reads `loadContextVaultConfig(userId)`, picks the right workspace entry, attaches `Authorization: Bearer ${cv_xxx}` + `X-Org-Id: ${workspace_id}`.

2. CV's daemon (`proto/src/middleware/auth.ts`) detects the `cv_` prefix, looks up the api-key by hash, and sets `req.auth.uid = data.actor_id` (= operatorId).

3. Every route handler that touches artifacts calls `requireActor(req)` and threads the result into:
   - **`versions.author_id`** — the version row records who wrote it (`artifacts.ts:104, 117, 214, 306, 315, 348`)
   - **`provenance` table** — six `INSERT INTO provenance (actor_id, operation, artifact_uri, ...)` statements, one per operation type: read, create, update, list, delete, edge change (`artifacts.ts:93, 235, 294, 340, 581, 643`).

Provenance is **append-only by design**. Every read AND every write hits the log. The Provenance tab in the CV dashboard surfaces this as a per-actor timeline — you can filter to a specific operator's id and see exactly what it has touched.

## Net effect on the CV side

After Titan connects to Personal and Helios Robotics with read-write scope:

| Workspace | Team Members shows | Provenance attribution |
|---|---|---|
| `ws-personal-abc…` (Personal) | …existing humans + **Titan** (operator, member) | every Titan action logged with `actor_id = op-mz4kf2-a8xs9p` |
| `ws-helios-…` (Helios Robotics) | …existing humans + **Titan** (operator, member) | same actor id, separate workspace, separate provenance trail |

The same `operatorId` shows up in both workspaces' Team Members — deliberately. Provenance per workspace is naturally isolated because each workspace has its own `provenance` table rows. The operator's name shown is its current display_name; if the user renames the operator later, the next reconnect updates the member doc to the new name.

## Multi-workspace operator UX (the operator's side)

Once connected, the operator's system prompt gets a `# Context Vault Workspaces` block:
```
# Context Vault Workspaces
You (Titan) have access to 2 Context Vault workspace(s). Your reads and
writes are attributed to you in CV provenance.
  - ws-personal-abc...  (Personal) — Read + write · entire workspace
  - ws-helios-xyz...   (Helios Robotics) — Read + write · entire workspace
When using cv_search / cv_read / cv_list / cv_push, pass workspace_id to pick one.
```
Five tools available:
- `cv_workspaces` — list available workspaces (zero-arg).
- `cv_search` — keyword search with optional `workspace_id`, `dept`, `limit`.
- `cv_read` — fetch artifact body by URI.
- `cv_list` — list folder contents at a path.
- `cv_push` — create or update an artifact.

When multiple workspaces are connected and `workspace_id` is omitted, the tool returns a friendly "specify workspace_id" message with the list, so the LLM self-corrects on the next iteration.

## Disconnect paths

- **One workspace**: `DELETE /api/connectors/contextvault/{workspaceId}` — revokes that one CV api-key (best-effort), drops the entry from `workspaces[]`. If the array goes empty, deletes the whole connector doc.
- **All workspaces**: `DELETE /api/connectors/contextvault` — revokes every key in parallel, deletes the connector doc.

The operator's member doc on CV stays after revocation (its api-key is gone, but the historical provenance attribution still resolves to the operator's display name). This is the right choice for auditability: removing the member would orphan past provenance rows.

## What's deferred to v2

- **Per-operator tool routing.** Today the agent runtime threads `userId` into `ExecuteToolContext`, not `operatorId`. So if a user owns multiple operators and connects them to different workspaces, the tools would all see the same `loadContextVaultConfig(userId)` result. The current 1-operator-per-user model in agentpattern means this isn't blocking, but when multi-op-per-user lands the runtime needs to thread `operatorId` and the connector storage shifts to per-operator (`connectors/{uid}__{operatorId}__contextvault`).
- **Per-workspace grant scopes.** Today the one read-only / read-write radio applies to every checked workspace at connect time.
- **Operator-owned workspaces.** The future direction is for an operator to own its own CV workspace for storing its running notes, working memory, and derived artifacts. The connect flow's "workspaces the operator can access" framing is already forward-compat — those workspaces will simply appear alongside the user's in the picker once that lands.
- **Workspace rename live-sync.** `cv_workspace_name` is captured at connect time and not refreshed.

## File map

**agentpattern**
- `components/ContextVaultConnectModal.tsx` — multi-select UI; takes `operatorId` + `operatorName` props
- `components/App.tsx` — passes operator props into the modal
- `app/api/connectors/contextvault/connect.ts` — `ContextVaultConfig` shape + legacy migration shim
- `app/api/connectors/contextvault/route.ts` — POST (multi-workspace mint) / GET / DELETE
- `app/api/connectors/contextvault/[workspaceId]/route.ts` — per-workspace DELETE
- `app/api/connectors/contextvault/workspaces/route.ts` — proxy to CV's `/api/orgs`
- `lib/agent/tools/contextvault.ts` — `cv_workspaces`, workspace resolution, four tools
- `lib/agent/toolRegistry.ts:1550` — tool schemas + `contextvault` group
- `lib/agent/tools/index.ts` — dispatch
- `app/api/agent/route.ts:~1670` — system-prompt injection of the workspace block

**contextvault**
- `proto/web/app/api/orgs/route.ts` — `GET /api/orgs` returns workspaces by member subcollection lookup
- `proto/web/app/api/orgs/[orgId]/api-keys/route.ts` — `POST` mints the cv_ key AND registers the operator as a member
- `proto/web/app/api/cv/[...path]/route.ts` — daemon proxy; passes `Bearer cv_*` through without Firebase re-verify
- `proto/src/middleware/auth.ts` — daemon's auth fork on `cv_` prefix
- `proto/src/auth/apikey.ts` — hashed-token lookup; sets `req.auth.uid = actor_id`
- `proto/src/routes/artifacts.ts` — six `INSERT INTO provenance` sites; every artifact op logs the actor

## Verifying the chain end-to-end

A live verification can be run with `proto/scripts/cross-app-smoke.ts` — mints a Firebase ID token via Admin SDK + `signInWithCustomToken`, walks the workspace list → connect → status → cv_search → disconnect. Run from `/root/agentpattern/` (where `firebase-admin` lives in node_modules).

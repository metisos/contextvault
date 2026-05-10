# PLAN — Team Members, API Tokens, CLI, Self-Host

**Status:** **Shipped 2026-05-10.** All four PRs complete:
- ✅ PR-C — Team Members + email invites (7/7 sub-tasks)
- ✅ PR-D — API tokens for headless agents (5/5 sub-tasks)
- ✅ PR-E — CLI with ASCII banner, interactive menu, magic-link auto-browser auth, local file watcher (6/6 sub-tasks)
- ✅ PR-F — Self-host bundle (5/5 sub-tasks; v1 = hybrid mode, Firebase-free deferred to v2)

Outstanding (gated on credentials/user interaction — see `docs/RELEASE.md`): npm publish of the two packages, Docker image push, PR-B.7 Drive OAuth test.
**Author:** Christian + Claude
**Related:** `docs/PLAN_dashboard_integration.md` (Phase 4–6 done), `docs/PLAN_lobby_arcade_bulk.md` (PR-A + PR-B done), `docs/PLAN_agent_protocol.md` (substrate)

This doc covers four PRs that, together, turn Context Vault from a single-tenant dashboard into a real team product with first-class agents and a self-host story.

## Why this order

| # | Slice | Unlocks | Estimate |
|---|---|---|---|
| **C** | Team Members rename + multi-member workspaces + email invites | Real teams; foundation for every other PR | ~8 hrs |
| **D** | API tokens for headless agents/operators | Anything off-browser (CLI, custom agents, watchers) | ~6 hrs |
| **E** | CLI (`contextvault-cli`) — login, file ops, agent register, **local file watcher** | Power users; first-class agent UX; self-pacing toward self-host | ~10 hrs |
| **F** | Self-host bundle (Docker, local-mode auth) | "Own your data" — runs entirely on a user's machine | ~8 hrs |

**Why this order is load-bearing:**
- Today every workspace is single-owner. The connector flow, dashboard permission gates, chat agent's auto-grants — all special-case `org.userId === uid`. Until we replace that with a real `members` model, "invite an agent" or "give the CLI access" don't have a coherent place to live. **PR-C is the substrate.**
- API tokens (PR-D) before the CLI (PR-E) — the CLI can't authenticate as anything until we have a non-Firebase auth path.
- Self-host (PR-F) last — it benefits from inheriting everything in C–E. Building it first means duplicating work as we patch back to the cloud product.

## Decisions (defaulted unless flagged)

| Q | Decision | Why |
|---|---|---|
| Member roles | `owner`, `member` (v1). `viewer` deferred. | Two roles cover every concrete need today. Add viewer when someone asks. |
| Resend | Dedicated `noreply@metisos.co` Resend project; new API key | Cleaner attribution, easier rotation. Atlas's key continues to power Atlas. |
| API token format | Opaque `cv_<32-byte-base64url>`, Firestore lookup, in-process cache, hashed at rest | Simple revocation; no JWT key management |
| CLI package | `contextvault-cli` (binary: `cv`) | Clearest; the bare `cv` collides with too many tools, but the binary name is fine |
| Watcher mode | Push-only (local → vault) for v1 | Bidirectional sync has conflict semantics worth doing carefully later |
| Demo invites | Disabled (demo is fixed) | Prevents grief on the shared sample workspace |

---

## Cross-PR design decisions (must be consistent across C–F)

### "Team Member" is the unified concept

A workspace's **team members** are: humans (Firebase users), agents (operators), and API-keyed services. All three appear in the same Team Members view, distinguished by `member_type`:

| `member_type` | Identity source | How added | Auth |
|---|---|---|---|
| `human` | Firebase uid | invite email + accept flow | Firebase ID token |
| `operator` | `actor_id` like `metisos`, `compliance-scanner` | created by daemon (system) or via CLI `cv agent register` | API token |
| `agent` | `actor_id` like `weekly-digest`, `release-drafter` | via CLI `cv agent register` | API token |

The dashboard's Workers view becomes **Team Members**, and merges humans + operators + agents — no separate Workers tab. The Admin tab's existing "Grants" sub-tab still surfaces per-actor permissions.

### Member record shape (Firestore)

```
workspaces/{orgId}/members/{memberId}
  memberId      = uid for humans, actor_id for agents/operators
  member_type   = 'human' | 'agent' | 'operator'
  role          = 'owner' | 'member'
  email         = string (humans only)
  display_name  = string
  added_by      = uid that performed the add
  added_at      = TS
  api_key_id    = string (agents/operators only — points at apiKeys/{keyId})
```

### API key record shape (Firestore)

```
workspaces/{orgId}/apiKeys/{keyId}
  actor_id      = string (matches a member doc's memberId)
  name          = human label, e.g. "production-curator"
  hashed_token  = SHA-256 of the raw token (we never store the raw)
  prefix        = first 8 chars of the token, for display ("cv_abc12345…")
  grants        = [{ op: 'read'|'write', pattern: 'ctx://...' }]
  created_by    = uid
  created_at    = TS
  last_used_at  = TS (rolling, updated on each successful use)
  expires_at    = TS? (optional)
  revoked       = bool
```

### Invite record shape (Firestore)

```
workspaces/{orgId}/invites/{token}
  email          = invited address
  role           = 'owner' | 'member' (always 'member' in v1)
  invited_by     = uid
  invited_at     = TS
  expires_at     = TS (default invited_at + 7 days)
  accepted_at    = TS? (set when accepted)
  accepted_by    = uid? (Firebase uid of accepting user)
```

`token` is the doc id — opaque, URL-safe, 32 bytes. The invite URL is `https://contextvault.metisos.co/accept-invite?token=<token>&org=<orgId>` (or `localhost:3010/...` in dev). One-time-use: deleted after accept.

### Daemon auth path

The daemon's existing Firebase-ID-token middleware stays. We add a second branch:

```
if (authHeader.startsWith("Bearer cv_")) {
  → API token path: hash → Firestore lookup → resolve actor_id + grants
} else if (authHeader.startsWith("Bearer ")) {
  → Firebase path (existing)
}
```

This means **both authentication systems coexist** — humans use Firebase, agents use API tokens. Both resolve to an `actor_id` that flows through the rest of the daemon's permission logic.

### Permission unification

`org` middleware today auto-grants `read,write` to the owner, `read` to demo readers. After PR-C:

- Owner: read+write on `ctx://{orgId}/**` (same as today)
- Member: read+write on `ctx://{orgId}/**` (default; admin can scope down later)
- Agent/operator (API-key): grants come from the apiKeys doc — fine-grained, no defaults

This means humans get coarse access (anything in the workspace), agents get scoped access (only what they need). That's correct — humans are accountable, agents are not.

---

## PR-C — Team Members + Email Invites

### Goals

- Rename **Workers** → **Team Members** everywhere in the UI
- Multi-member workspaces (humans only in this PR; agents/API keys come in PR-D)
- Invite-by-email via Resend; accept flow; revoke flow
- Sidebar/Header: workspace ownership / role visibility
- All existing single-owner code paths continue to work for backward compatibility (existing demo + owned workspaces)

### Schema changes

**Firestore:**
- New subcollection: `workspaces/{orgId}/members/{uid}` (per shape above)
- New subcollection: `workspaces/{orgId}/invites/{token}`
- Existing `workspaces/{orgId}` doc gains a derived `member_count` field updated by triggers (or computed in API)

**On workspace creation:** the creator gets an auto-inserted `members/{uid}` doc with `role: 'owner'`. Future code reads this rather than `workspaces.userId`.

**Migration:** for every existing workspace, write an `owner` member doc for `workspaces.userId`. One-shot script `proto/scripts/migrate-workspaces-to-members.ts`.

**Daemon side (SQLite):** no schema changes. The daemon's auth middleware looks up org membership via Firestore (existing pattern). We add a small cache to avoid hammering Firestore per request.

### Files

**New API routes** (Next.js, `proto/web/app/api/orgs/[orgId]/`):
- `members/route.ts` — GET (list), POST (add member by uid — admin path)
- `members/[uid]/route.ts` — DELETE (remove), PATCH (change role)
- `invites/route.ts` — GET (list pending), POST (create invite, send email)
- `invites/[token]/route.ts` — GET (preview invite — public, no auth), POST (accept — auth required)
- `accept-invite/route.ts` — landing-page endpoint (server-side redirect to /sign-in if not auth'd, then to /orgs/{orgId})

**New page:** `proto/web/app/accept-invite/page.tsx` — entry point for invite links

**New lib:** `proto/web/lib/email.ts` — Resend client wrapper, templated invite email

**Modified:**
- `proto/web/lib/types.ts` — add `Member`, `Invite` types
- `proto/web/lib/api.ts` — add `members.*`, `invites.*` client methods
- `proto/web/app/api/orgs/route.ts` — auto-insert owner member on workspace create
- `proto/web/contexts/DashboardContext.tsx` — expose `role` (owner/member/viewer) for the current user
- `proto/web/components/dashboard/Sidebar.tsx` — rename "Workers" → "Team Members"; show role badge under workspace name
- `proto/web/components/dashboard/views/` — rename WorkersView → TeamMembersView (no logical change; rename file + class + sidebar entry id `workers` → `members`)
- `proto/web/components/dashboard/admin/` — new MembersTab (list members + pending invites + invite-by-email form)
- `proto/src/org/firestore.ts` — `isMember` reads members subcollection (with a small LRU cache, e.g. 60s TTL)

**Env additions:**
- `RESEND_API_KEY=re_...` (new Resend project for Context Vault)
- `RESEND_FROM_EMAIL='Context Vault <noreply@metisos.co>'`
- `NEXT_PUBLIC_BASE_URL=https://contextvault.metisos.co` (already set; relied on by invite links)

### Phased breakdown

1. **C.1 — Schema + migration** (~1.5 hr): Firestore subcollection conventions; migrate-workspaces-to-members script; types.ts updates
2. **C.2 — Member CRUD APIs** (~1.5 hr): `/members` and `/members/[uid]` routes; auto-add owner on workspace create
3. **C.3 — Daemon membership lookup + cache** (~1 hr): `isMember` queries Firestore subcollection; 60s LRU cache; ensureGrant fires for members too
4. **C.4 — Invite APIs + Resend email** (~1.5 hr): create / list / accept; templated email
5. **C.5 — UI: rename Workers → Team Members + role badge** (~1 hr)
6. **C.6 — UI: Admin → Members tab** (~1.5 hr): roster, invite form, pending invites, revoke
7. **C.7 — Accept-invite page** (~0.5 hr): public token preview, auth redirect, accept handler

### Out of scope for PR-C

- Per-folder permissions for members (members get workspace-wide read+write; tune later via Admin → Grants)
- Member-level activity log (the existing Provenance view already covers it via actor_id)
- Member profile pictures, statuses, presence
- Removing yourself (owners can't accidentally lock themselves out; explicit transfer-ownership in v2)

---

## PR-D — API Tokens for Agents/Operators

### Goals

- Headless agents authenticate without Firebase
- Tokens are per-org, scoped (grant patterns), revocable, audited (last_used_at)
- API keys show up as Team Members alongside humans
- Owner-only to create; member-readable to see who's connected

### Schema changes

**Firestore:** `workspaces/{orgId}/apiKeys/{keyId}` (per shape above). Plus a `members/{actor_id}` doc with `member_type: 'agent' | 'operator'` and `api_key_id` pointing back.

**Daemon (SQLite):** the daemon already has an `actors` table; agents/operators get a row there with the correct `actor_type`. The daemon's grants table gets entries from the apiKey's `grants` array.

**Token lifecycle:**
- Create: server generates 32 bytes random → encodes as `cv_<base64url>` → hashes with SHA-256 → stores hash + prefix
- Display: ONCE, at create time. User copies it. We never show it again.
- Verify: hash incoming token, look up by hash, check `revoked == false` and (`expires_at == null || expires_at > now`)
- Caching: in-process Map keyed on hash, 60s TTL — avoids per-request Firestore reads
- Revoke: set `revoked: true` (don't delete — keeps audit trail intact)

### Files

**New API routes:**
- `proto/web/app/api/orgs/[orgId]/api-keys/route.ts` — GET (list, mask token), POST (create, returns raw token ONCE)
- `proto/web/app/api/orgs/[orgId]/api-keys/[keyId]/route.ts` — DELETE (revoke), PATCH (update grants/name)

**New daemon middleware:**
- `proto/src/middleware/apikey-auth.ts` — recognizes `Bearer cv_*` prefix, hashes + looks up, sets `req.auth = { actor_id, ... }`, falls through to Firebase auth for `Bearer eyJ*` prefix

**New lib:**
- `proto/web/lib/api-keys.ts` — Firestore CRUD + token generation (server-only)
- `proto/src/auth/apikey.ts` — token verification (daemon-side)

**Modified:**
- `proto/src/middleware/auth.ts` — fork on token prefix
- `proto/web/components/dashboard/admin/` — new ApiKeysTab (list, create modal with one-time-show, revoke)
- `proto/web/components/dashboard/views/TeamMembersView.tsx` — render agents alongside humans, with key-prefix display

### Phased breakdown

1. **D.1 — Token format + hashing helpers** (~1 hr): generate, hash, prefix display
2. **D.2 — API key CRUD endpoints** (~1.5 hr)
3. **D.3 — Daemon middleware + cache** (~1.5 hr)
4. **D.4 — Admin → API Keys tab** (~1 hr)
5. **D.5 — Team Members view shows agents** (~1 hr)

### Security notes

- Tokens are hashed at rest — even a Firestore breach can't recover them
- The 8-char prefix is shown for display so users can identify which key in `last_used_at` logs corresponds to which agent
- The daemon's per-key grants are *additive* — the agent gets exactly what the apiKey doc says, nothing more. There's no implicit `ctx://{orgId}/**` like the owner gets.
- The `system_actor` flag (already in workers.ts) continues to mark `metisos` etc. as system-managed; admins can't revoke system grants

### Out of scope for PR-D

- Per-key rate limiting (use Cloud Run / nginx for v1)
- OAuth flows for third parties (use Arcade for that)
- Service-to-service mTLS (overkill for v1)

---

## PR-E — CLI (`contextvault-cli`)

### Goals

- A real terminal experience for Context Vault — power users + agents
- Self-pace toward self-hosting (`cv daemon start` stubs in this PR, fully implemented in PR-F)
- First-class agent registration: `cv agent register` mints an API key and sets up the local config to use it
- Local file watcher: `cv watch <dir>` syncs a directory into a vault path

### Package shape

```
contextvault-cli  (npm package)
  bin: cv
  node_modules/  …
  dist/
    index.js
    commands/
      login.js
      workspaces.js
      ls.js
      cat.js
      push.js
      agent.js     (subcommands: register, list, run)
      watch.js
      daemon.js    (stubbed in PR-E)
  package.json
```

Built with `tsup` or similar — single binary, fast cold start.

### Commands (v1)

```
cv login                       # Browser device flow → store token at ~/.contextvault/credentials
cv whoami                      # Show current user + workspace
cv workspaces                  # List your workspaces
cv use <orgId>                 # Switch active workspace
cv ls [path]                   # List artifacts (catalog-backed)
cv cat <uri>                   # Print artifact body to stdout
cv push <file> [dest]          # Upload a single file
cv push-folder <dir> <dest>    # Upload a folder recursively (uses /import endpoints)
cv agent register --name X --type operator [--grants 'r:foo/**,w:bar/**']
                               # Creates apiKey under current workspace + saves a separate agent
                               # credential file at ~/.contextvault/agents/<name>.token
cv agent list                  # List agents in current workspace
cv watch <local-dir> --to <vault-path>
                               # chokidar-based; new/changed files pushed as versions
cv daemon start [--port 7777]  # PR-E: prints "self-host coming in v0.5". PR-F: actually starts.
```

### Auth flow (`cv login`)

Browser device flow inspired by `gh auth login`:

1. CLI requests a code: `POST /api/cli/device-code` → returns `{ device_code, user_code, verification_uri, expires_in, interval }`
2. CLI prints: "Open https://contextvault.metisos.co/device — enter code: ABCD-1234"
3. CLI polls `POST /api/cli/token` with `device_code` every `interval` seconds
4. User opens the URL, signs in (Firebase auth), enters code, picks a workspace → server marks device_code as approved + binds to user + workspace
5. CLI gets back a long-lived API key (`cv_*`) — stored at `~/.contextvault/credentials`

(So the CLI uses the API token path from PR-D, even for human users. One auth model for everyone non-browser.)

### Watcher (`cv watch`)

- `chokidar` library watches the local dir
- On `add` or `change`: compute relative path; map to `ctx://{orgId}/{vault-path}/{relpath}`; POST to daemon `/artifacts` with content (binary → base64) or content (text)
- On `unlink`: optionally soft-delete the corresponding artifact (config-flag; default = no-delete)
- Concurrency 4, with retry on transient failures
- Maintains a `~/.contextvault/watch/<workspace>/<hash-of-config>.state` file recording last-pushed mtimes to avoid re-pushing on restart
- `cv watch --once` mode: sync once and exit (useful for cron / CI)
- `cv watch --dry-run`: log what would be pushed, don't actually push

### Files

**New repo / subpackage:** `cli/` directory in this repo. Mirrors the daemon's TypeScript style. Published as `contextvault-cli`.

```
cli/
  package.json               # name, bin: { cv: dist/index.js }
  src/
    index.ts                 # commander.js setup + command dispatch
    commands/
      login.ts
      whoami.ts
      workspaces.ts
      ls.ts
      cat.ts
      push.ts
      push-folder.ts
      agent.ts
      watch.ts
      daemon.ts              # stub in PR-E
    lib/
      config.ts              # ~/.contextvault dir handling
      client.ts              # HTTP client to the daemon (wraps fetch + auth header)
      device-flow.ts         # OAuth-like device flow against Next.js API
      watcher.ts             # chokidar wrapper
  tsconfig.json
  README.md
```

**New Next.js routes (for CLI device flow):**
- `app/api/cli/device-code/route.ts` — POST to start flow, returns codes
- `app/api/cli/token/route.ts` — POST with device_code, returns API key once approved
- `app/device/page.tsx` — user-facing page to enter the code and approve the device

**Npm publish:**
- GitHub Actions workflow at `.github/workflows/cli-publish.yml`
- `npm version patch` on each release
- Token from `~/.npmrc` (already present)

### Phased breakdown

1. **E.1 — Scaffold + login + whoami + workspaces** (~3 hr): the bones; gets `cv login` end-to-end working
2. **E.2 — `cv ls` + `cv cat` + `cv push`** (~2 hr): the read/write basics
3. **E.3 — `cv agent register`** (~1.5 hr): mints apiKey, saves credential
4. **E.4 — `cv watch`** (~2.5 hr): chokidar, state file, push pipeline
5. **E.5 — `cv push-folder`** (~0.5 hr): bulk push (similar to PR-B's import-runner but local-source)
6. **E.6 — Publish + README** (~0.5 hr): first release at v0.1.0

### Out of scope for PR-E

- `cv pull` (download artifacts to local) — useful but not load-bearing
- `cv diff` — beyond v1
- Interactive REPL (`cv shell`) — beyond v1
- Windows-specific path handling (we'll fix when first Windows user complains)

---

## PR-F — Self-Host Bundle

### Goals

- Run Context Vault entirely on a user's machine — daemon + Next.js + SQLite
- No mandatory Firebase dependency (use local JWT issuer + local SQLite identity)
- Single-command install: `npx contextvault-cli daemon start`
- Docker image: `metisos/contextvault:latest`

### Two modes — v1 ships only the first

| Mode | Identity | Storage | Use case |
|---|---|---|---|
| **Hybrid (v1)** | Firebase (cloud) | Local SQLite + Firestore (cloud) | "I want to run the daemon on my machine but log in with Google" |
| **Local-only (v2)** | Local JWT issuer | SQLite for everything (no Firestore) | "I want to run Context Vault air-gapped" |

Local-only requires reimplementing every Firestore-backed feature against SQLite (workspaces, members, invites, apiKeys, connectors). Significant work — defer.

Hybrid is much cheaper: the daemon runs locally, Next.js runs locally, both talk to Firebase like the cloud version does. Users get "their data on their disk" (SQLite + blob store at `~/.contextvault/data/`) but still benefit from Google auth + cross-device member discovery.

### Files

**New:**
- `Dockerfile` — multi-stage build, includes daemon + Next.js
- `cli/src/commands/daemon.ts` — full implementation
- `docker-compose.yml` — for the docs example
- `docs/SELFHOST.md` — install / config / data location guide

**Modified:**
- `proto/src/index.ts` — accept `DATA_DIR`, `PORT`, `FIREBASE_PROJECT_ID` from env (already mostly works)
- `proto/web/.env.local.example` — document required env vars for self-host
- `cli/package.json` — bundle daemon + web build as resources (or fetch on first run)

### Phased breakdown

1. **F.1 — Daemon binary bundling** (~2 hr): produce a single Node script the CLI can spawn
2. **F.2 — Next.js standalone build** (~1.5 hr): use Next's standalone output mode
3. **F.3 — `cv daemon start` full implementation** (~2 hr): spawn daemon, spawn Next, wait for ready, print URL
4. **F.4 — Docker image + docker-compose** (~1.5 hr)
5. **F.5 — Docs** (~1 hr)

### Out of scope for PR-F

- Local-only mode (no Firebase) — defer to v0.6+
- Auto-updates of the bundled daemon
- TLS/HTTPS handling (assume user puts a reverse proxy in front)
- Multi-replica / horizontal scaling (single-process for v1)

---

## Risks across the arc

1. **Permission migration risk** — moving from `workspaces.userId` to `members` subcollection: every read of `userId` in the codebase needs migration. Mitigation: ship the migration script first, then a feature flag that reads from both for a week, then remove `userId` reads.

2. **API token revocation latency** — in-process cache is 60s; a revoked key still works for up to 60s after revoke. Acceptable for v1; document it.

3. **Email deliverability** — Resend + verified `metisos.co` should be fine, but if Gmail/Outlook bucket us into spam, invites get lost silently. Mitigation: dashboard shows pending invites with "resend" button; logs every Resend status code.

4. **CLI cold-start performance** — Node CLIs can take 200-500ms just to boot. We accept this for v1; if it becomes painful, consider esbuild + Node compile cache, or migrate to Rust later.

5. **Watcher infinite loops** — if a CLI watcher pushes a file, and an SSE-subscribed dashboard refreshes triggers something, we could create write-loops. Mitigation: CLI sets `X-Origin: cli-watcher` and the daemon filters those events from its own bus subscribers for that actor.

6. **Self-host complexity creep** — every feature added to the cloud version (Arcade, Stripe, etc.) needs to handle the "user is self-hosting without those services" case. Mitigation: feature flags from day 1 — `FEATURE_ARCADE=true`, `FEATURE_BILLING=true`, etc.

## Total estimate

~32 hours across the four PRs. At ~6 hr/day of focused work, that's a week of full days, or ~2 weeks at part-time.

## Sequencing for first session

Once you sign off:

1. **Now:** start **C.1 — Schema + migration**. ~1.5 hours, sets up the foundation, low-risk.
2. After C.1 lands and you've tested the migration on the dev DB, continue to C.2 / C.3.
3. After PR-C is fully shipped and you've invited at least one test human via Resend, we move to PR-D.

I won't start a PR before the previous one is fully shipped and you've signed off on the result. The plan stays the source of truth across sessions — if scope shifts, we update this doc first.

## Defaulted decisions — flag if you want different

1. Member roles: `owner` + `member` (no `viewer`)
2. Resend: dedicated CV project (new key needed)
3. API token format: opaque `cv_<base64>` + hashed + 60s cache
4. CLI name: `contextvault-cli`, binary `cv`
5. Watcher: push-only v1
6. Demo: invite-disabled

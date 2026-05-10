# Plan: Production Context Vault — Landing → Auth → Dashboard

**Date:** 2026-05-09
**Owner:** Christian Johnson
**Author:** claude (drafting for sign-off)
**Status:** Pre-implementation — needs sign-off before any code lands
**Supersedes:** the earlier "drop-in dashboard with mock data" version of this plan

---

## What this plan covers

The Claude Design handoff (`Context Vault Dashboard.html` + 6 JSX files) becomes the production dashboard surface, rebuilt as a **Next.js application** at `contextvault.metisos.co`. **No mock data.** The dashboard is gated by a real landing page → Firebase auth → org-scoped session. The daemon's `X-Actor-Id` trust-on-faith model is replaced with Firebase ID-token verification. The system shares auth + workspace IDs with the agentpattern / MetisOS Operators platform.

This is the production launch shape — and a **Supabase-shaped enterprise platform** — not a demo. The product has two distribution paths from day one:
1. **Cloud product** at `contextvault.metisos.co` (this build).
2. **Self-host via SDK** — the daemon packaged so enterprises can run it on their own infra with their own auth provider and metadata store. Architectural choices in this plan must respect both paths; nothing Firebase-specific is hardwired into route handlers.

Every panel pulls live data from the daemon API; every action is permission-checked against the authenticated user's org membership.

---

## Decisions baked in (from your answers)

| # | Decision |
|---|---|
| 1 | **Frontend stack: Next.js**, matching agentpattern. Sibling-app symmetry, same deploy/build story. |
| 2 | **Daemon and frontend co-located on this server** (which is the actual production host for the entire metisos.co stack — nginx + PM2 + Let's Encrypt). Daemon stays at `localhost:7777`, never publicly exposed. Next.js server-side code calls daemon over loopback; browser only talks to Next.js. Per-user-machine FUSE story is preserved as the *self-host* path; the cloud product runs the daemon centrally on this box. |
| 3 | **Auto-create workspace on first sign-in**, but the user picks/joins an **organization** first. The Org is the top-level tenant; one workspace per org in v1. |
| 4 | **Demo org any signed-in user can browse read-only**, like Supabase's playground. Gives prospects a way to feel the product before creating their own. |
| 5 | **Subdomain: `contextvault.metisos.co`** (note `.co`, not `.com`). Cross-subdomain Firebase auth handling decided before ship — likely custom auth domain `auth.metisos.co`. |
| 6 | **Combined "Workers" view** — agents + operators + humans in one surface with TYPE chips. New sidebar nav: **Workers** (replaces design's "Operators"). |
| 7 | **Chat assistant: `MetisOS`** (rename from `metis-chat-agent`). Actor_id `metisos`, type `operator`. "Metis chat" is dead. |
| 8 | **Landing → Auth → Dashboard.** No deep-link to `/dashboard` without sign-in. |
| 9 | **Hand-write SDK snippets for v1.** Real npm/PyPI package follows; the snippets in the dashboard's SDK view show how to call the daemon and how to start a self-host. |
| 10 | **Admin view** for org settings, members, permission grants, API tokens. Production users hit this on day one. |
| 11 | **Firebase from `cedar-fragment-408805`** for the cloud path. **Pluggable auth provider abstraction from day 1** so self-host can BYO auth without code surgery. |
| 12 | **Use `workspace_id` internally, "Organization" externally.** Internal code aliases `OrganizationId = WorkspaceId` to match agentpattern's existing Firestore shape; UI/copy always says "Organization." |
| 13 | **Vision: Supabase for context.** Enterprise platform, OSS / self-hostable via SDK + cloud-managed via subdomain. Architectural choices respect both paths. Comp anchor is Supabase / MongoDB / GitLab, not Notion / Box. |

---

## Architecture shape after this plan

```
                   ┌──────────────────────────────┐
                   │   Firebase  cedar-fragment   │
                   │   - Auth (Google + email)    │
                   │   - Firestore: workspaces,   │
                   │     digital_operators        │
                   └────────┬─────────────┬───────┘
                            │             │
            (id token)      │             │  (id token)
                            │             │
   ┌──────────────────┐     │             │     ┌──────────────────┐
   │ MetisOS          │◀────┘             └────▶│ Context Vault    │
   │ Operators        │                          │ daemon (this     │
   │ (existing)       │                          │ repo, proto/)    │
   └──────────────────┘                          │                  │
                                                 │ Local-first:     │
                                                 │ - SQLite         │
                                                 │   (artifacts,    │
                                                 │   edges, prov)   │
                                                 │ - blob store     │
                                                 │ - FUSE mount     │
                                                 │                  │
                                                 │ Auth gate:       │
                                                 │ - verify token   │
                                                 │ - check workspace│
                                                 │   membership in  │
                                                 │   Firestore      │
                                                 └──────────────────┘
                                                          ▲
                                                          │
                                              ┌───────────┴────────────┐
                                              │                        │
                                       ┌──────────────┐        ┌──────────────┐
                                       │ Landing page │───────▶│  Dashboard   │
                                       │  /           │        │  /app        │
                                       └──────────────┘        └──────────────┘
                                       (sign in / out)         (workers, files,
                                                                graph, uploads,
                                                                provenance, sdk,
                                                                admin)
```

**Storage stays local-first.** Firebase is only consulted for auth + org metadata. Artifacts/edges/provenance/blobs all stay in local SQLite + content-addressed `objects/`. The "RCOM is the local FUSE-mounted embodiment of ContextSync" thesis is preserved.

**Pluggability from day one (Supabase shape):** The daemon defines abstract interfaces for auth and org metadata, then ships concrete implementations:

```
interface AuthProvider {
  verifyToken(bearer: string): Promise<{ uid: string; email?: string } | null>;
}

interface OrgProvider {
  getOrgsForUser(uid: string): Promise<Org[]>;
  getOrg(orgId: string): Promise<Org | null>;
  isMember(uid: string, orgId: string): Promise<boolean>;
  isDemoOrg(orgId: string): Promise<boolean>;
}

// v1 ships:
class FirebaseAuthProvider implements AuthProvider { ... }
class FirestoreOrgProvider implements OrgProvider { ... }

// Self-host can ship later:
class JWTAuthProvider | OIDCAuthProvider | NoAuthProvider ...
class SQLiteOrgProvider | PostgresOrgProvider ...
```

The daemon picks providers at startup via env config. Cloud build sets `AUTH_PROVIDER=firebase`, `ORG_PROVIDER=firestore`. Self-host build defaults to `AUTH_PROVIDER=jwt`, `ORG_PROVIDER=sqlite`. Route handlers never import `firebase-admin` directly — they call `req.auth.uid`, `req.org`, populated by middleware that consults the configured providers.

---

## Surface ↔ backend gap analysis (revised)

| Dashboard surface | Backend exists? | Gap to close |
|---|---|---|
| Landing page (sign in / sign up / Google) | No | **Build new.** React/Next-style page (or vanilla HTML+Firebase web SDK). Calls `signInWithPopup` / `signInWithEmailAndPassword`. On success, redirects to `/app`. |
| Auth gate on dashboard | Daemon has `X-Actor-Id` only | **Replace with Firebase ID-token verification.** Daemon middleware uses `firebase-admin.auth().verifyIdToken()`. Auto-provisions an `actor_id = uid` row on first authenticated request from a new UID. |
| Workspace membership | None — daemon is single-`RCOM_ORG` | **Daemon reads membership from Firestore.** On request: token → uid; lookup workspace doc; verify `workspace.userId == uid` (single-member v1). Cache for 60s to avoid Firestore round-trip on every request. |
| Header counts | List endpoints work | Derive client-side. **No backend change.** |
| Header: "N operators online · M agents · K humans" | No live signal | **Heartbeat for operators** (`POST /actors/:id/heartbeat`); humans counted from authenticated session set; agents counted from registered actors. |
| Sidebar: workspace chip (single, immutable v1) | Read from `__CONFIG__` | Static display. No switcher in v1. |
| Sidebar: Departments tree | Departments are URI-path segments | **Derive from artifact URIs** via a single parser (`proto/src/uri.ts`). Strict convention: `ctx://{workspace_id}/{dept}/{folder*}/{slug}`. |
| Workspace: Graph view | `/edges` requires source-or-target filter | **Add `GET /edges/all`** (permission-filtered). |
| Workspace: Files view | Uses same data as graph | Wire up. |
| Workspace: Detail panel | All endpoints exist | Wire up. |
| Uploads view | `POST /artifacts` with `content_b64` works | Wire up. |
| Workers view (agents + operators + humans) | None of these surface together; no agent/human telemetry | **Big work item — see Phase 4.** |
| Provenance view | `GET /provenance?limit=` works | Wire up. |
| SDK view | n/a | Hand-write snippets against real endpoints. |
| Admin view | None — no workspace/grants UI exists | **Build new — see Phase 6.** Lists members, edits grants, edits workspace settings. |
| Live updates (SSE-driven badges, real-time provenance) | SSE exists at `/subscriptions` | Subscribe in dashboard. |

---

## Phases

Each phase has a real backend deliverable (where applicable) and a verifiable success criterion. **Each phase is checkpointed — I do not start the next phase without your sign-off on the current one.**

### Phase 0 — Plan sign-off & scaffolding
**Deliverable:** This doc, signed off, with remaining decisions confirmed and the Next.js project scaffolded.

**Resolved (from your answers):**
- Stack: Next.js
- Daemon: stays local (`localhost:7777`) for v1
- First-time flow: org choice → auto-create workspace
- Demo org: read-only public org any user can browse
- Subdomain: `contextvault.metisos.co`

**Remaining decisions — RESOLVED:**
1. **Migrate seeded `acme` data:** ✅ Yes. Convert into demo org `ws-demo-acme` (read-only, public-readable to any signed-in user). Phase 2 covers the migration script.
2. **Cross-subdomain auth strategy:** ✅ Match agentpattern. No custom auth domain. Add `contextvault.metisos.co` to Firebase Authorized Domains (Firebase Console config, no code). Each subdomain has its own sign-in flow (silent re-sign-in via Google OAuth since user is already authenticated). Defer custom auth domain until/unless users complain about double sign-in.
3. **License:** ✅ **Apache-2.0** for the self-host SDK + the daemon. LICENSE file lands in repo root in Phase 0.
4. **Repo layout:** ✅ `proto/web/` (Next.js) + `proto/src/` (daemon) co-located. Single git repo, lockstep evolution. Split later if it ever becomes painful.

**Other facts uncovered by investigation that change Phase 1/2/4:**
- Firestore database is **named** (`firestore-native`), not default. Admin SDK call is `getFirestore(app, 'firestore-native')`. Env var: `NEXT_PUBLIC_FIRESTORE_DATABASE_ID=firestore-native`. **The Firebase admin init in Phase 1 must pass this database ID** or all queries hit the wrong DB.
- **metisos.co is hosted ON THIS SERVER** (nginx + Let's Encrypt + PM2), not on Cloud Run. agentpattern's ROSETTA.md is stale on this. Live subdomains: `metisos.co`, `cascade`, `cascade-api`, `helion`, `atlas`, `tickethub`, `gems` — all proxied to local ports. Production deploy for `contextvault.metisos.co` = nginx config + certbot + pm2, no GCP.
- `contextsync.metisos.co` nginx config exists but `:4111` is dead — orphan config. Decision needed in Phase 0 (see below).
- agentpattern uses `{operatorId}.api.metisos.co` subdomain routing (Next.js middleware) for operator API endpoints. `contextvault.metisos.co` is a sibling subdomain, no conflict.

**One new question raised by the production-host investigation:**
5. **Orphan `contextsync.metisos.co` nginx config.** Three options:
   - (a) Leave it alone — separate concern.
   - (b) Retire it (delete the nginx config + cert), since the backing `:4111` service is dead.
   - (c) Repurpose it as the public daemon endpoint (`contextsync.metisos.co` = the protocol API; `contextvault.metisos.co` = the user-facing app), aligning with how cascade splits app vs api. **Recommendation: (c)** — gives us a clean two-domain story matching the rest of your stack. The daemon stays on `localhost:7777` for the cloud-deployed Next.js app; the same daemon could be exposed at `contextsync.metisos.co` later if/when external clients (other apps, customer integrations) need to hit it directly. For v1, do nothing with the orphan config except note this option exists.

**Port allocation (verified free with `ss -tlnp`):**
- `:3010` for Next.js production (`pm2 start npm --name contextvault -- start -- -p 3010`)
- `:7777` stays the daemon's port (already in use by current daemon)
- Next.js dev still uses `:3000` locally **but `:3000` is occupied by agentpattern in production**. Dev on the production box conflicts with prod metisos. So local dev uses `:3010` directly OR we pick a different dev port.

**Phase 0 setup tasks (ready to execute on green light):**
1. `cd proto && npx create-next-app@latest web --typescript --tailwind --app` (Next.js 15 / React 19 / TS / Tailwind, matching agentpattern's stack).
2. Add Apache-2.0 `LICENSE` file at the repo root (`/root/filetesting/LICENSE`).
3. Port `lib/firebase.ts` from agentpattern (adapted: must pass `firestore-native` database ID).
4. Port `contexts/AuthContext.tsx` from agentpattern (adapt to App Router conventions).
5. Create `proto/web/.env.local` (gitignored) with: Firebase web config (apiKey, authDomain, projectId, etc. from `/root/agentpattern/firebaseconfig.md`), `NEXT_PUBLIC_FIRESTORE_DATABASE_ID=firestore-native`, `NEXT_PUBLIC_BASE_URL=http://localhost:3010`, `DAEMON_URL=http://localhost:7777` (server-side, no NEXT_PUBLIC prefix — daemon stays internal).
6. Update `.gitignore` to cover `proto/web/node_modules/`, `proto/web/.env.local`, `proto/web/.next/`.
7. Daemon stays unchanged in this phase (no edits to `proto/src/`).
8. Smoke test: `cd proto/web && PORT=3010 npm run dev` boots clean at `localhost:3010` and shows the default Next.js page.
9. Add Phase-0-completion note to `ROSETTA.md` "Agent Notes" section.

**Out of scope for Phase 0:** any actual landing page content, any auth wiring, any daemon-side changes, any nginx config (production deploy is Phase 4 work). Phase 0 is pure scaffolding.

---

### Phase 1 — Daemon auth refactor (pluggable, Firebase as v1 impl)
**Deliverable:** Daemon stops accepting `X-Actor-Id`. Every authenticated endpoint requires `Authorization: Bearer <id_token>` and verifies it via the configured `AuthProvider`. The Firebase implementation is the only one shipped, but the abstraction is in place.

- `proto/package.json`: add `firebase-admin` dep.
- `proto/src/auth/types.ts` (new): `AuthProvider` interface (see Architecture section).
- `proto/src/auth/firebase.ts` (new): `FirebaseAuthProvider` implementation. Initializes firebase-admin from `GOOGLE_APPLICATION_CREDENTIALS_JSON` env (preferred for production secret management) or `GOOGLE_APPLICATION_CREDENTIALS` file path (dev convenience). Service account JSON sourced from `/root/agentpattern/cedar-fragment-408805-firebase-adminsdk-fbsvc-260a332bba.json` for dev — copy into a Context-Vault-local secret path; add to `.gitignore`.
- `proto/src/auth/factory.ts` (new): reads `AUTH_PROVIDER` env (defaults to `firebase`); returns the configured provider.
- `proto/src/middleware/auth.ts` (new): Express middleware. Extracts bearer token → calls `provider.verifyToken(token)` → populates `req.auth = { uid, email }`. 401 on missing/invalid. Health endpoint stays public.
- All routes (`artifacts`, `edges`, `provenance`, `actors`, `permissions`, `subscriptions`, `chat`): replace `req.header('x-actor-id')` with `req.auth.uid`. Audit: no route handler imports `firebase-admin` directly.
- Auto-provision `actors` row on first request from a new uid: `actor_type='human'`, `name=<email or display name from token>`, `created_at=now`.

**Success criteria:**
- `curl /artifacts/list` (no token) → 401.
- `curl -H "Authorization: Bearer <valid_id_token>" /artifacts/list` → 200 with allowed rows.
- New uid auto-creates an `actors` row, visible in `GET /actors`.
- `grep -r "firebase-admin" proto/src/routes/` returns nothing — only `proto/src/auth/` imports it.
- Smoke test: temporarily flip `AUTH_PROVIDER=null` (a no-op stub for testing) and verify the daemon returns 401 from a stub instead of crashing — proves the abstraction holds.

**Risk:** Service account JSON is a secret. Don't copy it into the repo. Path it via env var; document path in `proto/README.md`.

---

### Phase 2 — Org as the tenant primitive (pluggable, Firestore as v1 impl)
**Deliverable:** The daemon is org-scoped, not single-tenant. URI scheme is `ctx://{workspace_id}/...`. Org metadata is read via the configured `OrgProvider`. Demo org exists.

- `proto/src/org/types.ts` (new): `OrgProvider` interface (see Architecture section). The `Org` type matches agentpattern's `Workspace` shape so we don't fight Firestore.
- `proto/src/org/firestore.ts` (new): `FirestoreOrgProvider` implementation. Reads `workspaces` collection via firebase-admin. Caches per-org for 60s. `getOrgsForUser(uid)` queries `where('userId', '==', uid)` plus the demo org (`where('isDemo', '==', true)`).
- `proto/src/org/factory.ts` (new): reads `ORG_PROVIDER` env (defaults to `firestore`); returns provider.
- `proto/src/middleware/org.ts` (new): runs after auth middleware. Reads `?org_id=` query param (or `X-Org-Id` header). Verifies the user is a member (or that the org is a demo). Injects `req.org`. 403 if not a member.
- Demo org: create one Firestore doc `workspaces/ws-demo-acme` with `isDemo: true`, `name: 'Acme Corp (demo)'`, `userId: '<demo-curator-uid>'`. Provision via a one-shot seed script.
- Migrate existing SQLite seed: rewrite all `ctx://acme/...` URIs to `ctx://ws-demo-acme/...`. Migration script: `proto/scripts/migrate-acme-to-demo-org.ts` — runs once, idempotent. The migration also marks all existing artifacts as `read-only` (write-revoked grants for non-curator actors).
- Demo-org write protection: middleware short-circuits write requests on demo orgs unless the actor has the `demo-curator` role. Returns 403 with a friendly "demo orgs are read-only — create your own org to make changes" message.
- Rename `RCOM_ORG` env → `RCOM_DEMO_ORG_ID` (used only by seed scripts and tests).
- Update `ROSETTA.md`, module files, and `docs/RCOM_ARCHITECTURE.md` for the new URI scheme + org concept.

**Success criteria:**
- Authenticated user with a real org gets that org's artifacts; nothing from another org bleeds in.
- Authenticated user with no org gets the demo org by default (read-only).
- Write attempt on the demo org → 403 with the friendly message.
- New artifact URIs in non-demo orgs all start with `ctx://ws-...`.
- `grep -r "firebase-admin" proto/src/routes/ proto/src/middleware/` returns nothing — only `proto/src/auth/` and `proto/src/org/` import it.

---

### Phase 3 — URI convention parser + edges/all + agents/operators schema
**Deliverable:** The schema and API support the production data model the dashboard needs.

This phase bundles three small pieces because they're all tight backend changes that unblock Phase 4.

**3a. URI parser**
- `proto/src/uri.ts`: `parseCtxUri(uri) → { workspace_id, dept, folders, slug }`, `buildCtxUri(parts) → uri`. Strict — rejects malformed.
- Unit tests for round-trip + edge cases.

**3b. `GET /edges/all`**
- New route in `proto/src/routes/edges.ts`. Returns every edge the user can read in their workspace.
- Permission-filter (`can(read, source) && can(read, target)`).
- Pagination via `?limit=&cursor=` (cursor by edge rowid).

**3c. Agents + operators schema + telemetry**
- Extend `actors.actor_type` from `('human','agent')` to `('human','agent','operator')`.
- Add columns: `description TEXT`, `watch_pattern TEXT` (operators), `last_seen_at TEXT` (operators).
- New table `agent_invocations`: `(id, actor_id, started_at, finished_at, latency_ms, ok, error)`.
- New endpoints:
  - `POST /actors/:id/heartbeat` — operators only; updates `last_seen_at`.
  - `GET /operators` — joins actors+provenance, returns rows with `online: bool`.
  - `GET /agents` — actors with invocation telemetry.
  - `GET /workers` — combined: humans + agents + operators with TYPE chip data.
- Migrate existing `compliance-scan-bot` → `actor_type='operator'`, watch_pattern `ctx://*/sales/**`.
- Migrate `metis-chat-agent` → rename to `metisos`, `actor_type='operator'`, description "Conversational MetisOS assistant grounded in the workspace."
- Update `proto/examples/compliance-operator.ts` and `proto/src/routes/chat.ts` to send 30s heartbeats and register watch patterns at startup.

**Success criteria:**
- `GET /workers` returns a unified list with TYPE chips (HUMAN/AGENT/OPERATOR).
- `compliance-scan-bot` ping every 30s; `last_seen_at` advances; header pulse works.
- `q4-auth-story-brief` (seeded) re-authored under `metisos`, not `metis-chat-agent`.

---

### Phase 4 — Next.js frontend: landing + auth + org choice + dashboard
**Deliverable:** A Next.js app at `proto/web/` that takes a user from landing → sign-in → org choice → live dashboard. No mock data anywhere. The design's JSX files become real React components in the Next.js app router.

**4a. Next.js scaffolding (Phase 0 setup task already created the project)**
- App router structure:
  - `app/page.tsx` — landing
  - `app/(auth)/sign-in/page.tsx`, `app/(auth)/sign-up/page.tsx`
  - `app/(app)/orgs/page.tsx` — org choice/create (post-auth)
  - `app/(app)/orgs/[orgId]/layout.tsx` — dashboard shell
  - `app/(app)/orgs/[orgId]/(views)/workspace/page.tsx` — Graph+Files toggle
  - `app/(app)/orgs/[orgId]/(views)/uploads/page.tsx`
  - `app/(app)/orgs/[orgId]/(views)/workers/page.tsx`
  - `app/(app)/orgs/[orgId]/(views)/provenance/page.tsx`
  - `app/(app)/orgs/[orgId]/(views)/sdk/page.tsx`
  - `app/(app)/orgs/[orgId]/(views)/admin/page.tsx`
- `lib/firebase.ts` (port of agentpattern's), `contexts/AuthContext.tsx` (port).
- `lib/api.ts` — typed daemon client. Pulls bearer token from Firebase auth, attaches to every request, handles 401 → redirect to sign-in.
- `lib/sse.ts` — SSE subscriber with reconnect.

**4b. Landing page (`/`)**
- Marketing-shaped: "Context Vault — the context platform for the agent-native enterprise. Open source. Self-hostable. Cloud-managed."
- Three CTAs: "Sign in," "Try the demo" (signs in anonymously and routes to demo org), "View on GitHub" (when we open-source).
- Brand voice anchors on Supabase / Mongo / GitLab — open-source-platform shape.

**4c. Auth flow**
- Google OAuth via `signInWithPopup`; email/password via `signInWithEmailAndPassword`.
- After successful auth, redirect to `/orgs`.
- Persistence: Firebase default (localStorage). Cross-subdomain handled per Phase 0 decision 2.

**4d. Org choice (`/orgs`)**
- Lists user's orgs (from `GET /workers/me/orgs` — new daemon endpoint that wraps `OrgProvider.getOrgsForUser`).
- Always includes the demo org with a "DEMO — read-only" badge.
- Empty state for new users: "Create your organization" CTA → simple form (name, optional description) → calls `POST /orgs` (new daemon endpoint that wraps `OrgProvider.createOrg`) → auto-creates the user's first workspace inside.
- Clicking an org routes to `/orgs/[orgId]/workspace`.

**4e. Live dashboard views**
- **Workspace (Graph + Files):** real artifacts + edges, URI-derived dept tree. Toggle preserved exactly per design.
- **Uploads:** real `POST /artifacts` with `content_b64`. Visual progress preserved; no fake "extracting" stage.
- **Workers:** live `GET /workers`. TYPE chips (HUMAN/AGENT/OPERATOR). Online indicator for operators only.
- **Provenance:** live `GET /provenance?limit=200`, SSE-updated.
- **SDK:** hand-written snippets, two tabs: "Use the cloud" (auth via Firebase ID token, base URL `contextvault.metisos.co`) and "Self-host" (clone repo, set env vars, `npm install context-vault && npx context-vault start`). Every snippet runs.
- **Admin:** Phase 6.

**4f. Read-only mode for demo org**
- Org loader returns an `isDemo` flag.
- All write-affordances (Compose modal, Upload button, edge-add buttons, chat input) hide or replace with "create your own org to make changes" CTAs when `isDemo: true`.

**Success criteria:**
- Visit `contextvault.metisos.co` → sign in with Google → land on `/orgs` → see demo org + "Create org" CTA.
- Pick demo org → all five views render against real data, write affordances hidden.
- Create real org → auto-redirect into it → upload a file → it appears in the graph + files view + provenance feed within 1s.
- Header shows live counts; SSE updates without refresh.
- Refresh the page → still signed in, still in the same org.
- **`grep -r "CV_DATA\|mock\|hardcoded" proto/web/` returns nothing.**

---

### Phase 5 — MetisOS chat assistant in the dashboard
**Deliverable:** Port the chat panel from the existing `proto/src/ui.ts` into the new dashboard, with the rename to `MetisOS`.

- Right-rail or modal chat (design call deferred to mini-plan).
- Hits `/chat` endpoint (existing).
- Tool calls (`create_artifact`, `add_edge`) work as before, all writes attributed to `metisos` actor.
- Update `proto/src/routes/chat.ts` actor_id to `metisos`, `name: 'MetisOS'`, `description: 'Conversational MetisOS assistant grounded in the workspace.'`

**Success criteria:**
- "Draft a brief connecting Q3 outage to Q4 customer asks and link sources" works end-to-end.
- The created brief appears in the graph, signed by `metisos`.
- Chat persists per-user (Firestore `chat_messages` collection — match agentpattern's `workspace_chats` shape).

---

### Phase 6 — Admin view
**Deliverable:** A dashboard surface where workspace admins manage members, permission grants, and workspace settings. Production users hit this on day one.

- Sidebar nav: **Admin** (visible to workspace owner only in v1).
- Sub-views:
  - **Members:** list of users with access (v1: just the owner; multi-member is a follow-on epic).
  - **Permission grants:** the `grants` table surfaced. Add/edit/revoke grants by `(actor_pattern, artifact_pattern, operations)`. Critical because the current daemon needs grants set up via curl before a new actor can do anything.
  - **Workspace settings:** name, description (Firestore-backed via agentpattern's `updateWorkspace`).
  - **API tokens:** generate long-lived API tokens for headless operators (since not every operator can do an interactive sign-in). v1 minimal — just the issuance flow.
- Audit log surfacing: link from each grant change → its provenance row.

**Success criteria:**
- A new user signing in gets auto-provisioned with default grants on their workspace.
- Admin can add a grant for a new operator and that operator can immediately read its scoped artifacts.
- Workspace name change reflects in header chip after refresh.

---

### Phase 7 — Existing UI deprecation
**Deliverable:** The new dashboard is the only UI. `proto/src/ui.ts` is moved to `proto/src/ui-legacy.ts` for one release, then deleted.

- Daemon's `/` route serves the new dashboard's landing page, not the existing UI.
- Existing `ui.ts` chat / SSE / upload features are all already covered by Phase 4–5.
- Cross-machine peer sync indicator (currently in `ui.ts`) ported as a small status pill in the new header.

---

## Out of scope for this plan

- **Multi-member workspaces.** Single owner per workspace v1, matching agentpattern's current Firestore rules.
- **Multi-workspace per user.** v1: one user → one workspace.
- **Real npm/PyPI SDK package.** Hand-written snippets only.
- **Diff view between artifact versions.** Endpoint is currently 501.
- **Public marketing site separate from app.** Landing page IS the marketing surface for v1.
- **Pricing / subscription tiers.** agentpattern has them; we don't replicate yet.
- **Reconciling 7 philosophy verbs vs 5 reasoning-loop verbs.** Not a dashboard problem.
- **Operator runtime convergence with `/root/metis_operator/`.** Brand and auth shared; runtime convergence is its own epic.

---

## Risks and unknowns

1. **Firebase config split.** Currently the public web config is in `firebaseconfig.md` (publicly safe), but production should use env vars (`NEXT_PUBLIC_FIREBASE_*`). Need a `.env.local` for Context Vault that mirrors agentpattern's. Don't commit secrets.
2. **CORS.** If the dashboard runs on a different host than the daemon, the daemon needs CORS config. agentpattern uses `apply-cors.sh` — borrow.
3. **Local-vs-cloud daemon split.** Phase 0 question 2. If daemon is local-only, the dashboard needs to discover the local daemon (mDNS? hardcoded `localhost:7777`?). If cloud-deployed, FUSE goes away and the local-first thesis weakens.
4. **Workspace ID strict format.** agentpattern's `ws-{ts36}-{rnd6}` makes URIs ugly: `ctx://ws-mz4kf2-a8xs9p/engineering/...`. Consider adding a workspace-level slug field (`acme-corp`) and using either form. Decision deferred — flag in Phase 2.
5. **Heartbeat scale.** 30s heartbeat × N operators × M users in production = lots of writes. Fine at small scale; needs review pre-launch.
6. **Operators platform's existing Firestore rules** lock to single-user. To verify the integration works without breaking the operators platform, run agentpattern's existing flows after each daemon-side change. Treat the operators platform's behavior as a regression boundary.

---

## What I need from you to start

Answers to the four remaining Phase 0 questions:
1. Convert `acme` SQLite seed → `ws-demo-acme` demo org? (recommend yes)
2. Custom auth domain `auth.metisos.co` vs token-passing? (recommend custom; tell me if agentpattern already has one)
3. License: Apache-2.0 / MIT / SSPL / BSL / defer? (recommend Apache-2.0 for max enterprise adoption; can be deferred)
4. Repo layout: `proto/web/` for Next.js + `proto/src/` for daemon, single repo? (recommend yes for v1)

Once you confirm:
- I run the Phase 0 setup tasks (scaffold the Next.js app, copy Firebase config) and stop.
- I show you the scaffolding before any further code lands.
- We move to Phase 1 (daemon auth refactor) with your explicit go-ahead.
- No phases run in parallel. No phase ships without verification.

This stays focused: Phase 0 setup is non-destructive (only adds new files, doesn't touch the daemon yet). If anything in the plan above is wrong, say so before I start scaffolding — once `proto/web/` exists, undoing the Next.js commitment is real work.

# Agent Notes

Learnings from AI coding agents working in this codebase. Humans review periodically and promote valuable insights to ROSETTA.md or module files.

## Review Status

- Last human review: 2026-05-09
- Entries since last review: 3 (Phase 4 dashboard, Phase 5 chat, PRs A–F)

---

<!-- AGENTS: Append new entries below. Do not edit existing entries. -->
<!-- Format: ### YYYY-MM-DD | agent-name -->

### 2026-05-10 | claude-opus-4-7 — dashboard PLAN Phase 4 (full) shipped

All five views built end-to-end against live daemon + Firestore. 28 new files in `proto/web/`. `npm run build` passes (Next.js 16.2.6 / React 19, Turbopack), typecheck clean, lint clean (0 errors, 0 warnings). Daemon was not running during the build — runtime smoke-test against `localhost:7777` is still pending.

**Bug found and fixed in pre-existing code:** `app/layout.tsx` did NOT mount the `<Providers>` wrapper — sign-in / sign-up were silently broken in Phase 0 because `useAuth()` always returned the no-init fallback. Layout now imports `Providers` and wraps `{children}`.

**Architecture (decisions worth carrying forward):**

- **Browser → Next.js → daemon, never browser → daemon.** Generic loopback proxy at `app/api/cv/[...path]/route.ts` forwards Authorization + X-Org-Id to `localhost:7777`. Re-verifies the bearer token server-side to fail fast on bad tokens and to keep the daemon truly internal. Streams the response body through (so binary works). All daemon endpoints are reachable as `/api/cv/<endpoint>` from the browser.
- **SSE proxied via querystring token.** Browser `EventSource` can't set `Authorization`; the route at `app/api/cv/sse/route.ts` accepts `?token=&org_id=&pattern=`, verifies the token, then opens an upstream fetch to `/subscriptions/stream` with a Bearer header and pipes the `ReadableStream` back. The browser side (`lib/sse.ts`) reconnects with exponential backoff up to 30s.
- **Org metadata is Firestore-direct from Next.js.** `app/api/orgs/route.ts` (list + create) and `app/api/orgs/[orgId]/route.ts` (get) use `firebase-admin` directly via `lib/firebase-admin.ts`. The daemon's `OrgProvider` is NOT exposed via HTTP; the frontend has its own. Both ends still see Firestore as the source of truth for `workspaces/{id}`. New orgs use the same `ws-{ts36}-{rnd6}` shape as agentpattern.
- **Live data via one shared `DashboardProvider`.** The `[orgId]/layout.tsx` mounts a context that fetches `artifacts.list` + `edges.all` + `workers.list` once, then SSE-subscribes to `**` and debounce-refetches on any change event. Workers are polled every 30s for the operator-online pulse since they don't fire SSE events. All views consume `useDashboard()` instead of duplicating fetches.
- **Dashboard CSS lives in `globals.css`** (~1100 lines, ported from `proto/dashboard/index.html`). Tailwind v4 import is preserved at the top, then design-token CSS variables, then `cv-*` classes. Body gets `data-app="dashboard"` only inside `[orgId]/layout.tsx` so the landing/auth pages keep normal scroll.
- **Departments are derived, not stored.** `lib/depts.ts` hash-maps dept name → palette color so the same dept always gets the same color across sessions. `DepartmentsTree` walks the live artifacts and groups by URI's first segment after the workspace_id.

**Demo-org read-only at the UI:** the daemon already enforces this at the middleware level (POST/PUT/PATCH/DELETE → 403 on `isDemo: true`), but the dashboard ALSO hides write affordances when `org.isDemo`: Upload button (Files toolbar) hidden, drop overlay no-ops, Uploads page disables drop zone + new-upload button + target input + shows a banner. Header gets a "demo" pill.

**Next.js 16 / React 19 lint surprises:**
- `react-hooks/set-state-in-effect` is enforced as ERROR by default. Legitimate uses (resetting state on key change, hydrating from localStorage on mount) need `// eslint-disable-next-line` per call. There's no clean way around this without using `key` props.
- `params: Promise<{...}>` for dynamic-segment props — must `await ctx.params` (or `use(params)` in client components). Old `params: { ... }` pattern is gone.
- `'use client'` is per-file boundary; once you cross it, the whole subtree is client. Server-only secrets must be guarded by `import "server-only"` in any module that imports `firebase-admin` (this is why `lib/firebase-admin.ts` starts with that import).

**Pre-existing daemon code referenced as-is — no daemon-side changes shipped in this session:**
- `proto/src/routes/workers.ts` (`/workers`, `/operators`, `/agents`)
- `proto/src/routes/edges.ts` (added `GET /edges/all` in Phase 3, the dashboard depends on this)
- `proto/src/routes/artifacts.ts` (`POST /artifacts` accepts `content_b64` for binary uploads, the dashboard uses it)

**What's NOT shipped (for future sessions):**
- Admin view (Phase 6 in the plan): members, grants, workspace settings, API tokens.
- MetisOS chat panel in the dashboard (Phase 5): right-rail or modal, hits `/chat`.
- Phase 7 (legacy `proto/src/ui.ts` retirement) — daemon's `GET /` still serves the old single-page UI.

**Smoke-test wiring (verified 2026-05-10):** daemon `tsx watch src/index.ts` on `:7777` + Next.js `npm run dev` on `:3010` come up clean against `metisos-prod`. Health → 200, unauth proxy → 401 (correct), token verification works. Both ports are free on this box; agentpattern occupies `:3000`.

### 2026-05-10 | claude-opus-4-7 — Phase 5 (MetisOS chat) shipped

Right-rail chat panel + Anthropic SDK migration of `proto/src/routes/chat.ts` from Groq Llama 3.3 to **Claude Haiku 4.5** (`claude-haiku-4-5`). Plan doc: `docs/PLAN_phase5_metisos_chat.md`.

**Daemon-side rewrite of `chat.ts`:**

- New dep: `@anthropic-ai/sdk` (proto/package.json).
- Replaced Groq fetch + OpenAI-shape tool calling with `client.messages.create({...})`. Tool format converted from `{type: "function", function: {name, description, parameters}}` to Anthropic's flatter `{name, description, input_schema}`.
- **Prompt caching on the workspace context.** The system prompt is two text blocks: a stable preamble first, then the artifacts/edges block with `cache_control: {type: "ephemeral"}`. Within a session where no writes happen, the second block is byte-identical and reads from cache at ~10× lower cost. Min cacheable prefix on Haiku 4.5 is 4,096 tokens; orgs of any reasonable size clear that.
- **`/chat` response now surfaces `usage`**: `{input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens}`. The chat panel displays cache reads in the meta line — handy verification that caching is working.
- Tool loop unchanged (max 5 iterations, custom tool execution against SQLite/blobs/event bus). `writesPerformed` audit trail preserved.
- `buildContext` now scopes to `req.org.id` (was previously workspace-agnostic — would have leaked cross-org artifacts in chat). `prefix = ctx://${orgId}/`.
- Env: `ANTHROPIC_API_KEY` (sourced from `/root/agentpattern/.env.local`). The old `GROQ_API_KEY` env var is no longer read.

**Frontend:**

- Right-rail panel toggleable from header (icon labelled "MetisOS"). 360px wide. Open/closed state persisted to localStorage per-org under `cv-chat-open-{orgId}`.
- `ChatContext` (`contexts/ChatContext.tsx`) — holds messages, sending, persistence. Persists to Firestore via `app/api/chat/history/route.ts` (collection `chat_messages`, doc id `{userId}__{workspaceId}`, capped at 200 messages, 600ms debounce).
- `lib/citation.ts` — `splitCitations(text)` returns alternating text and `ctx://...` segments. The chat message renderer turns each URI into a `cv-chat-cite` button that calls `setSelectedUri()` to open the DetailPanel. Only enables the button if the URI is in the visible artifacts set (so demo-org users can't click into stuff they can't read).
- Tool-call writes are surfaced as green/red chips below the assistant message. `metisos`-authored writes land in the graph + files view via the existing SSE → `DashboardProvider.refresh()` path; same chip can also navigate.
- Demo org → input disabled with tooltip; the daemon middleware would 403 anyway.

**Files added:**

```
proto/web/
├── app/api/chat/history/route.ts    # Firestore-backed; GET/PUT/DELETE
├── contexts/ChatContext.tsx
├── components/dashboard/
│   ├── ChatPanel.tsx
│   ├── ChatMessage.tsx
│   └── ChatToggle.tsx
└── lib/citation.ts
```

**Files edited:** `lib/api.ts` (added `chat.send`/`chat.history.*`), `app/(app)/orgs/[orgId]/layout.tsx` (mount `<ChatProvider>` + render `<ChatPanel>`), `components/dashboard/Header.tsx` (added `<ChatToggle>`), `app/globals.css` (~150 lines of `cv-chat-*` styles). `proto/src/routes/chat.ts` rewritten in place.

**Build status:** 0 type errors, 0 lint warnings on both daemon and `proto/web/`. Daemon runtime spot-check pending — needs a sign-in, an open chat panel, and a Groq-key-replacement test request.

**Why Haiku 4.5 and not Sonnet/Opus:** speed (matches Groq baseline latency for chat), cost (cheapest tier with tool use + caching), and the workspace-grounded chat doesn't need Opus-level reasoning. Easy to swap via `ANTHROPIC_MODEL` env var.

---

**Firebase project gotcha (cost me one debug round):** earlier sessions wired `proto/web/.env.local` to `cedar-fragment-408805` + named DB `firestore-native` based on stale agentpattern docs. agentpattern actually migrated to `metisos-prod` + default DB. The old project is on Spark plan and **rejects all writes to non-default DBs** with `PERMISSION_DENIED: This API method requires billing to be enabled`. Reads of empty results silently succeed, which makes the bug appear in `POST /api/orgs` rather than at startup. Symptom: dashboard signs in, lands on `/orgs`, "No workspaces yet" (true — they're on the OTHER project), Create returns `http_500`. Fix: agentpattern's `.env.local` is the source of truth — copy its Firebase web config and admin service account path. Always use `/root/agentpattern/metisos-prod-firebase-adminsdk.json` and `metisos-prod` going forward.

### 2026-05-10 | claude-opus-4-7 — PRs A–F (lobby, Arcade, Team Members, API tokens, CLI, self-host)

Six product PRs in one session. All shipped, all typecheck-clean. Full prose in ROSETTA.md agent notes; the discoveries worth carrying forward are below.

**Architectural moves worth memorizing:**

- **Members are canonical, `userId` is legacy.** `workspaces/{id}/members/{memberId}` subcollection is the source of truth for "who can access this workspace." Lookup helper: `proto/src/org/firestore.ts → getMemberRole(uid, orgId)` returns `'owner' | 'member' | null`, with a 60s LRU cache. Org middleware uses this for the auto-grant decision. `migrate-workspaces-to-members.ts` backfills owner docs from `workspaces.userId` for legacy data. New code: read `members`, NOT `userId`.

- **Daemon auth forks on token prefix, not on a separate route.** `Bearer cv_*` → `proto/src/auth/apikey.ts → verifyApiKey` (Firestore collection-group on `hashed_token`, 60s cache). Anything else → existing Firebase `verifyIdToken`. Both produce a `req.auth.uid` the rest of the daemon treats identically. The `kind` field (`'human' | 'api_key'`) lets the org middleware decide whether to auto-grant workspace-wide read+write (human) or rely on the apiKey doc's explicit grants (api_key). Cross-org token reuse is refused at the org middleware (`req.auth.orgId` must equal the requested org).

- **API key grants are *projected* into SQLite on each request.** `proto/src/auth/apikey.ts → projectGrants` takes the apiKey doc's `grants[]` (op + pattern pairs), groups by pattern, merges ops into the SQLite-native comma-string format, idempotently INSERTs new rows + ensures the actor exists. After the first projection the existing `can()` check finds them — no special-case route code needed.

- **`drive.file` scope means agentpattern's Drive flow doesn't work as-is.** Arcade's OAuth grants per-file scope only — `SearchFiles` returns 0 until the user opens the Google File Picker URL from `GenerateGoogleFilePickerUrl` and explicitly picks files. The Import view's empty state is the explicit picker step. Don't expect generic Drive browsing. Same probably applies to OneDrive/SharePoint when those get added.

- **The CLI uses the same API-key path as agents.** `cv login` is a device flow that, on approval, mints an apiKey with `member_type: 'human'` bound to the user's uid, with full workspace grants. So the entire daemon-side auth path is one mechanism (cv_ tokens) — Firebase tokens are only for the browser dashboard. `member_type` was widened from `'agent' | 'operator'` to `'human' | 'agent' | 'operator'` to express this. The dashboard's Admin → API Keys tab doesn't let owners create `member_type: 'human'` keys directly; those come exclusively from `/api/cli/approve`.

**Lesson from PR-A:** when a "demo readers see 0 artifacts" bug appears, check the `grants` table, not the `members` subcollection or org middleware membership check. The middleware was correctly allowing reads at the org level but the per-artifact `can(actor, "read", uri)` check was failing because the visiting user had no grant matching `ctx://demo/...`. Fix: `ensureGrant(uid, demoOrgId, "read")` for any auth user visiting a demo org. This is the third grants-aren't-auto-provisioned bug — pattern is now: when `isMember` returns true but artifact-level reads fail, you need an `ensureGrant` call.

**Lesson from PR-B (Arcade):** the Arcade.dev tool catalog churns. `GoogleDrive.ListFiles` (which agentpattern still uses) was removed; `SearchFiles` is the replacement. Always paginate `tools.list()` to find the current tool names — don't assume agentpattern's hardcoded ones still work. Pattern for tool resolution: get the tool spec via `tools.get(name)`, check `input.parameters[]` for required field names. They've also renamed `file_id` → `file_path_or_id` on `DownloadFile`.

**Lesson from PR-E (CLI):** when the user says they don't like "slash commands," they mean they don't want to type subcommand names — they want a TUI menu. `@inquirer/prompts` (not the older `inquirer` v8 package) is the right library; `select` + `input` with arrow-key navigation, abort on Ctrl-C via the `ExitPromptError` name match. Auto-open the browser via `open` so device-flow auth feels like one continuous motion. agentpattern's "magic link" is actually session-based browser auth with the code embedded in the URL, NOT Firebase email-link auth.

**Lesson from PR-F (self-host):** Next.js 16 standalone build is strict about `useSearchParams` — every page using it must be inside a `<Suspense>` boundary, even if the parent is "use client". Caught at prod build time, not dev. Pattern that worked: extract the page body into a `function PageInner()` and wrap with `<Suspense fallback={...}><PageInner /></Suspense>` in the default export. Multi-stage Dockerfile pattern with `tini` for signal propagation and a tiny entrypoint script (`docker/entrypoint.sh`) that spawns both daemon + Next standalone in parallel and propagates SIGTERM cleanly.

**Files dropped during this arc (don't reference):**
- `proto/web/components/dashboard/admin/MembersTab.tsx` (original — actor-grants editor) → renamed to `PermissionsTab.tsx`. The NEW `MembersTab.tsx` is the Firestore-roster + invite flow.
- `app/(app)/orgs/[orgId]/(views)/workers/page.tsx` → moved to `members/page.tsx`. The route `/workers` is gone; use `/members`.

**Outstanding from this arc (gated, not code-blocked):**
- `npm publish` of `contextvault-daemon@0.1.0` and `contextvault-cli@0.1.0`. Tarballs built at `proto/*.tgz` and `cli/*.tgz`. Blocker: npm token in `/root/.npmrc` returns 401. Recipe in `docs/RELEASE.md` §1.
- Docker image build + push. Blocker: no Docker daemon on this host. Recipe in `docs/RELEASE.md` §2.
- PR-B.7 end-to-end Drive import test. Blocker: needs user OAuth interaction. Recipe in `docs/RELEASE.md` §3.
- Local-only self-host (Firebase-free). Explicitly deferred to v2 in the plan doc.

**Plan docs (now both marked SHIPPED):**
- `docs/PLAN_lobby_arcade_bulk.md` — covers PRs A + B
- `docs/PLAN_team_members_cli_selfhost.md` — covers PRs C + D + E + F

# Agent Notes

Learnings from AI coding agents working in this codebase. Humans review periodically and promote valuable insights to ROSETTA.md or module files.

## Review Status

- Last human review: 2026-05-09
- Entries since last review: 3 (Phase 4 dashboard, Phase 5 chat, PRs A–F)

---

<!-- AGENTS: Append new entries below. Do not edit existing entries. -->
<!-- Format: ### YYYY-MM-DD | agent-name -->

### 2026-06-24 | claude-opus-4-8 — Context Vault Open Source: cloud extraction + 4-package split + MCP (PLAN_contextvault_oss_local_vault)

Repackaged the project into an **open-source local-first product** plus a closed cloud plugin. All working-tree, uncommitted. Plan: `docs/PLAN_contextvault_oss_local_vault.md`.

**The repo is now FOUR packages (was effectively two):**
- `proto/` = **`contextvault-daemon`** (OSS, Apache-2.0) — the local-first engine. Core only: SQLite + local/null/test providers, permissions, provenance, routes, embeddings. **Contains ZERO Firebase/Mongo/Vertex code.** Now also a *library* (declaration:true + `exports` map `"./*": "./dist/*.js"`) so the cloud plugin can import its modules as `contextvault-daemon/<path>`.
- `cloud/` = **`contextvault-cloud`** (private, `UNLICENSED`) — the cloud plugin. Holds the moved `auth/firebase.ts`, `org/firestore.ts`, `storage/mongo/*`, `routes/chat.ts` (Vertex), and the Firestore api-key code. Implements `getCloudPlugin(): CloudPlugin` (`proto/src/cloud_plugin.ts`). Depends on `contextvault-daemon` (file:../proto). The Metis cloud = OSS daemon + this plugin.
- `cli/` = **`contextvault`** (OSS, bin `cv`) — the CLI moved out of `client/`. Local + optional cloud login + `cv mcp`. Depends on `contextvault-client` + `contextvault-daemon` (file: deps in dev → version ranges at publish).
- `client/` = **`contextvault-client`** (OSS) — now **SDK-only** (dropped the `cv` bin + cli build entry; deps shrank to zod + zod-to-openapi). Stays the leaf the daemon imports for `/openapi`. Bumped 0.5.0→0.6.0.

**The plugin seam (how OSS core reaches optional cloud code without shipping it):** `proto/src/cloud_plugin.ts` exposes `loadCloudPlugin()` — a dynamic `import("contextvault-cloud")` with a dev fallback to `../../cloud/dist/index.js` (+`CONTEXTVAULT_CLOUD_PATH`). The three factories (`auth`/`org`/`storage` — now **async**), `middleware/auth.ts` (cloud `verifyApiKey`), `routes/agent_permissions.ts` (`updateApiKeyGrantsByActor`), and the `/chat` mount (now `makeServer({chatRouter})`, resolved in `index.ts` when `cloudSelected()`) all go through it. Missing plugin → clear "install contextvault-cloud" error, never a crash. `makeAuthProvider`/`makeOrgProvider` became async — updated `index.ts` + all 3 daemon smokes to `await`.

**Dependency cycle dissolved.** Old blocker: daemon→contextvault-client (for openapi) meant client couldn't depend on daemon. Fixed by making the CLI a *new* package (`contextvault`), not renaming the SDK: edges are now linear `contextvault → contextvault-daemon → contextvault-client`, and `contextvault-cloud → contextvault-daemon`. No cycle.

**Optional deps:** `@cocalc/fuse-native` (native, self-host-only) and `@xenova/transformers` (embeddings) are now `optionalDependencies` + lazy-loaded (FUSE via dynamic `import("./fuse/mount.js")` inside the `RCOM_MOUNT` block; transformers already lazy). So `npm i contextvault-daemon` never fails on a box without libfuse/compiler.

**`resolveDaemonBin` rewritten** (`cli/src/commands/daemon.ts`): `--daemon-bin` → `CONTEXTVAULT_DAEMON_BIN` → `require.resolve("contextvault-daemon/package.json")` → in-repo dev fallback. Deleted the bogus `@metisos/contextvault-daemon` scoped guess and the hardcoded `/root/filetesting/...` path. (Same fix for `resolveWebBundle`.)

**`cv mcp`** (`cli/src/commands/mcp.ts`): stdio MCP server on `@modelcontextprotocol/sdk`, serving the *active profile* (local or cloud) via the SDK. Tools: `vault_search/read/list/catalog/neighborhood/write`. stdout is the JSON-RPC channel — diagnostics go to stderr only. `vault_write` goes through the normal daemon write path, so the create+revise-own policy applies based on the token.

**Verification (all green):** OSS daemon with firebase-admin/mongodb/genai/gcs **pruned from node_modules** → local 12/12, sqlite 9/9, unit 23/23; `dist/` grep-proven free of mongo/genai imports + cloud files. Cloud parity via the plugin (dev fallback) → `daemon-mongo-smoke` 17/17 + `mongo-e2e-smoke` (moved to `cloud/scripts`) 18/18 vs live Atlas. New `contextvault` CLI built + e2e (`init→whoami→push→ls→agent→stop`). `cv mcp` driven by a real MCP client → 6/6 (`cli/scripts/mcp-smoke.ts`). tsc clean on all four packages.

**Gotchas for next time:**
- The `contextvault-daemon` `exports` wildcard `"./*"` means cloud files import core as bare specifiers (`contextvault-daemon/events`, `contextvault-daemon/storage/types`) — NOT relative paths. Express `req.org`/`req.storage` augmentation needed for chat.ts → centralized in `proto/src/http_context.ts` (side-effect import).
- file:../ deps (cli→client/proto, cloud→proto) are **dev-only**; flip to version ranges before `npm publish`. Publish order (no cycle): client → daemon → cloud → cli.
- `cv mcp` MUST NOT write to stdout. Any new diagnostic there breaks the MCP transport.
- Smoke scripts that imported moved files (`mongo-e2e-smoke`) had to move to `cloud/` and rewrite core imports to `contextvault-daemon/*` + add `dotenv`/`minimatch` to cloud deps.
- KNOWN GAP (Phase 3c polish, not done): `cv ls`/`cat`/`push` don't yet honor `--json` (whoami/workspaces/agent-perms/init/local/watch do). Pre-existing `cv watch` PUT-on-change targets a path-style URI the daemon serves via `?uri=` query — still unfixed (flagged 2026-06-23).
### 2026-06-23 | claude-opus-4-8 — granular agent perms + local vault + unified CLI (PLAN_unified_cli_local_vault_agent_perms)

Resumed a cut-off session executing `docs/PLAN_unified_cli_local_vault_agent_perms.md` (approved 2026-06-22). Phases 0 & 1 were already in the working tree; verified them, then finished Phases 2 & 3. Nothing committed yet (working tree only). The unrelated `hybrid.ts` / `create-vector-index.mjs` vector WIP was left untouched per the plan.

**Phase 0 (agent write policy) — verified, was already implemented.** `Operation` gained `create | update_own | update_any | delete | move` (`proto/src/types.ts`). The grant-matching rule lives in ONE pure module `proto/src/permissions_policy.ts` (`grantSatisfies`, `expandAgentGrantOp`, `opsToCapabilities`/`capabilitiesToOps`, `DEFAULT_AGENT_OPS = read,create,update_own`), imported by BOTH the SQLite `can()` and Mongo `can()`. Superset rule: a `write`/`admin` grant satisfies any write-family op, so existing human auto-grants (`read,write`) are unchanged — only agents are governed. `routes/artifacts.ts` enforces at 4 checkpoints: POST→create, PUT→update_any else (update_own AND caller is v1 author via `getArtifactCreator`), DELETE→delete, move→move on both URIs. `projectGrants` (apikey.ts) downgrades a legacy bare `write` for agents to `create,update_own`. Proof: `agent_write_policy.test.ts` is a real end-to-end test against the live SqliteStorageProvider (its `canRevise` mirrors the route PUT composition line-for-line) — I did NOT add HTTP-level smoke assertions for the policy because the test providers grant every caller owner-everything (fights agent simulation) and the e2e storage test + read-through of the route already cover it. Tactical call.

**Phase 1 (perms editor: API→web→CLI) — verified, was already implemented.** Daemon route `proto/src/routes/agent_permissions.ts` (GET/PATCH `/agent-permissions/:actorId`, owner-only, mounted auth+org). PATCH does live `replaceActorGrants` + durable write (Firestore via `updateApiKeyGrantsByActor` in cloud, SQLite `api_keys` via `updateLocalApiKeyGrantsByActor` in local). Web `ApiKeysTab.tsx` capability editor; CLI `cv agent perms <id> [--allow/--deny/--scope/--json]`. Path is consistent across server mount, web `lib/api.ts`, and `client/.../agent.ts`.

**Phase 2 (local-only vault) — finished this session.** New `proto/src/auth/local.ts` (`LocalAuthProvider`, uid `local-owner`, any non-cv_ bearer = owner) + `proto/src/org/local.ts` (`LocalOrgProvider`, single workspace from `RCOM_LOCAL_WS` default `local`, owner = local-owner). Factory wiring `case "local"` in both `auth/factory.ts` + `org/factory.ts`. cv_ agent tokens verify against SQLite `api_keys` (`auth/local_apikeys.ts`, already present, table created idempotently via `setLocalApiKeyDb` — NO formal V8 migration; it's local-mode-only so a global schema bump wasn't warranted: tactical deviation from the plan's "V8" wording). Auth middleware gained `localApiKeys` flag (set by `server.ts` from `AUTH_PROVIDER==='local'`) → uses `verifyLocalApiKey` instead of Firestore; same backend-agnostic `projectGrants(req.storage,...)` runs after. `index.ts`: in local mode calls `setLocalApiKeyDb(legacyDb)` and **binds 127.0.0.1** (loopback is what makes open-localhost safe; cloud/self-host still bind all interfaces). New `proto/src/routes/local_keys.ts` (`/local-keys` GET/POST/DELETE, owner-only, 501 outside local mode) is the SQLite counterpart to the cloud Next.js `/api/orgs/{id}/api-keys`. Verified by `scripts/daemon-local-smoke.ts` (12/12, NO Firebase env, asserts Phase-0 policy + provenance recorded/returned + org-scoping).

**Phase 3 (unified CLI) — finished this session, all in `client/`.** Profiles: `WorkspaceCredential` gained `kind?: cloud|local`, `daemon_base`, `data_dir` (back-compat: omitted = cloud); `addLocalProfile`/`isLocalCredential` in `config.ts`. `client.ts` `buildSdkClient` branches — local talks DIRECTLY to the daemon (baseUrl = daemon_base, NO `/api/cv` proxy prefix; the daemon serves routes at root) with a placeholder token the LocalAuthProvider ignores; `requireAuth` returns `{kind, daemonBase}`. New `cv init [path]` (`commands/init.ts` + `lib/localdaemon.ts`: detached daemon w/ pidfile+meta+log under `~/.contextvault/local/`, `--no-start`/`--foreground`), `cv local status|stop|logs`, first-run onboarding in `menu.ts` (local-vault vs cloud). Global `--json`/`--quiet` (+ `CONTEXTVAULT_JSON`/`_QUIET` env) via `lib/output.ts` + a commander `preAction` hook; applied to whoami/workspaces/agent-perms/init/local/watch. `cv watch` hardened into a group: `start <dir>` (isDefault, so `cv watch <dir>` still works) + `--background` (re-exec detached, supervisor record) + `cv watch list`/`stop [id]` + `--json` summary. `cv agent register|list` branch to `/local-keys` when the active profile is local. Bumped version 0.1.0→0.4.0 in index.ts + banner.

**Verified end-to-end** with the dev CLI against a real local daemon in an isolated HOME: init→whoami(human+json)→push→ls→agent register→list→perms(json shows exactly read/create/update_own = true, others false = the Phase-0 default)→local status/stop→watch list. All five daemon suites green together: 23 unit tests, local 12/12, sqlite 9/9, mongo-e2e 18/18, mongo-HTTP 17/17. tsc clean on proto + client.

**Pre-existing issue spotted (NOT fixed — out of plan scope):** `client/.../watch.ts` re-pushes a changed file via `PUT /api/cv/artifacts/<uri-in-path>`, but the daemon's PUT route reads `?uri=` (query), not a path segment — so the 409→PUT fallback likely 404s. Affects cloud too; predates this work. Flag for a future fix.

**Doc-hygiene still owed:** ROSETTA's CLI sections point at the retired `cli/` (v0.1.0); the live CLI is `client/` (v0.4.0). Partially noted here; full ROSETTA sweep deferred.

### 2026-05-27 | codex — chat Markdown citation rendering

MetisOS chat assistant messages render through `proto/web/components/dashboard/MarkdownMessage.tsx` with `react-markdown` + `remark-gfm`. Raw `ctx://...` references are preprocessed into `#cite:ctx://...` sentinel links so the custom `<a>` renderer can turn them into vault citation buttons. Important edge case: do not run the raw URI linkifier inside existing Markdown links or code spans, and include percent-encoded path characters (`%20`) in the URI regex. Otherwise already-linkified citations like `[label](#cite:ctx://...)` can be corrupted and shown literally in the narrow chat rail.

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

### 2026-05-11 | claude

- **MetisOS design tokens are the source of truth — `/root/agentpattern/app/globals.css` is canonical.** When syncing Context Vault's palette, copy exactly: bronze `#B68C5A` accent, `#8E6A3F` deep, `#E8C794` gold-glow lift, cream `#F6F3EC` page bg, ink `#1A1612`. Dark mode is **cool-neutral** (`#0B0B0D` / `#131317` / `#1A1A20`) with cool-white text (`#ECECEE`) — the bronze accent provides warmth. Earlier "warm coffee" dark mode was wrong; it fights the accent. Memory `reference_metisos_design_tokens.md` captures this.

- **Fonts: Instrument Serif (display), Inter (body), JetBrains Mono.** Agentpattern's `--serif` var points at Fraunces but no UI references it — every "MetisOS" wordmark + H1 uses `.serif-font` class = Instrument Serif. Match this.

- **Cross-app Firebase trust just works.** Both apps live in the same `metisos-prod` project. An ID token minted in agentpattern (Firebase Web SDK on metisos.co) verifies cleanly in CV's `verifyBearer` against the same project. No OAuth handshake for server-to-server cross-app calls — just forward `Authorization: Bearer <id-token>`. The canonical demo is `proto/scripts/cross-app-smoke.ts`.

- **To mint a Firebase ID token from a server script** (for smoke tests / debugging): Admin SDK `createCustomToken(uid)` → POST to `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key={NEXT_PUBLIC_FIREBASE_API_KEY}` with `{ token, returnSecureToken: true }` → response has `idToken`. Run from `/root/agentpattern/` where `firebase-admin` lives in node_modules. Web API key is `AIzaSyDN4b9jAdi15leMSB9ctzz18olFGQ3Z2EA` (it's the public web SDK key — same value baked into the production frontend).

- **CV's Next.js proxy at `/api/cv/*` is dual-auth.** Firebase ID token → re-verifies via Firebase Admin, then forwards. `Bearer cv_*` (operator/agent key) → skips Firebase verify and forwards straight to the daemon (daemon hashes + verifies cv_ tokens itself). This is what lets MetisOS-side tools call the public `contextvault.metisos.co/api/cv/...` hostname server-side without needing CORS or Firebase auth.

- **Personal workspace bootstrap is on the `/api/orgs` GET path, not a Firebase trigger.** `ensurePersonalWorkspace(uid)` uses Firestore `.create()` on the deterministic id `ws-personal-{uid[:12]}` — if two tabs race, one gets "already-exists" and we swallow it. Cost: 1 extra `.get()` per `/api/orgs` request after the first. Bootstrap = workspace doc + member doc + `workspace_type: "personal"`.

- **`workspace_type` is the pivot field for personal-vs-org UX.** Surface in: lobby card variant, sidebar label ("spaces" vs "departments"), `DepartmentsTree` "all spaces", `FilesView` placeholder, `WorkspaceView` header ("Your vault"). Empty personal vault gets `PersonalEmptyState` with 5 starter spaces (`inbox/`, `notes/`, `drafts/`, `projects/`, `reading/`) seeded via the existing `/artifacts` POST.

- **For Google Workspace imports use the per-product Arcade toolkits, NOT GoogleDrive.** `GoogleDrive.DownloadFile` only handles real binaries and refuses `.gdoc`/`.gsheet`. Use `GoogleDocs.GetDocumentAsDocmd` (returns markdown string) and `GoogleSheets.GetSpreadsheet` (returns cell-grid JSON → serialize to CSV via `spreadsheetToCsv()`). Slides/Forms/Drawings still skip — no good Arcade tool. Dispatch pattern: `fetchSourceContent()` in `proto/web/lib/import-runner.ts` keyed on `mime_type`.

- **Arcade tools sometimes return HTTP 200 with an error object in `output`.** TOOL_RUNTIME_FATAL responses come through the happy path with `{error: {message, kind}}`. Without a defensive check, `normalizeDriveOutput`'s last-resort branch JSON-stringifies the error and writes it to the vault as an `application/json` artifact. `looksLikeArcadeError(output)` is the guard — call it after every `execTool` consumer.

- **Connector storage in agentpattern is per-USER, not per-operator.** Firestore `connectors` collection holds `{userId, type, enabled, config}`. Multiple operators of the same user share the connector config. "Operator gets its own cv_ token with its own actor_id" requires threading `operatorId` through `ExecuteToolContext` — runtime change deferred to v2. Today: every user's operators attribute in CV as one `op-metisos-{uid[:12]}` actor.

- **The Arcade tool catalog is split by product, not by service.** `GoogleDrive`, `GoogleDocs`, `GoogleSheets` are three separate toolkits with three separate OAuth-scope authorizations. First call against a new toolkit returns `needsAuth: true` with a Google OAuth URL even when the user already connected Drive — they need to re-OAuth for each toolkit.

- **CV repo is private; the public-facing pitch links to `github.com/metisos/contextsync-protocol`.** Landing CTA "Read the open spec" routes there. "Self-host" + "CLI" nav links go to the npm package pages (`contextvault-daemon`, `contextvault-cli`). DON'T link the landing at `github.com/metisos/contextvault` — it 404s for everyone not on the team.

- **Turbopack's image decoder rejects palette-type PNGs inside .ico.** Build fails with "Format error decoding Ico: The PNG is not in RGBA format!" Fix: use Next 16's `app/icon.png` convention (RGBA, 8-bit, color-type=6) + `app/icon.svg` for SVG. Drop favicon.ico. `convert ... -define png:color-type=6 -depth 8 -type TrueColorAlpha PNG32:icon.png` produces the right shape.

- **CV's daemon delete is soft-delete (sets `deleted_at`).** Dashboard's Delete button (in `DetailPanel`) confirms before sending; demo workspaces hide it via `!org.isDemo` gate. Recoverable via direct SQLite if the user changes their mind.

- **Chat suggested prompts derive from workspace state.** `buildSuggestions(org, artifacts)` in `ChatPanel.tsx` reads top-level segment counts, most recently created artifact name, and `workspace_type` to generate 3 chips. Memoized on `[org, artifacts]` — chips reroll when a new artifact lands. Personal vaults read "space" instead of "department".

- **PR-J series e2e smoke is in `STATUS_metisos_cv_integration.md`** — the live verified flow: workspaces proxy → connect → status → use cv_ token to fetch /api/cv/catalog → disconnect. Run it from `/root/agentpattern/` so firebase-admin imports work.

### 2026-05-13 | claude

- **GraphView pan/zoom is the standard Figma pattern, not a bigger SVG.** Viewport state `{tx, ty, scale}` wraps the three rendered `<g>` groups (containment edges, typed edges, nodes) in one transform. Nodes live in world coords; drag math converts via `world = (clientX - rect.left - tx) / scale`. Position clamps loosened from viewport-bound to ±10,000 world units in BOTH the pre-stabilize loop AND the per-tick physics loop — if you only loosen one, nodes you drag past the old edge get yanked back. Per-workspace persist as `cv-graph-view-{orgId}` in localStorage. Background grid pans via `backgroundPosition: ${tx}px ${ty}px` and scales via `backgroundSize: ${24 * scale}px` so the dots stay anchored to world space.

- **Pan/pinch/zoom state machine.** Node circles `stopPropagation` on their own pointerdown, so canvas-level pointer events only fire on empty canvas. Refs hold: (a) `pointersRef: Map<id, {x,y}>` of active pointers, (b) `panRef` when spaceHeld + 1 pointer, (c) `pinchRef` when `pointers.size === 2` (records initial distance + midpoint + tx/ty/scale to anchor the gesture). Wheel handler: `ctrl/meta = zoom-to-cursor` via `Math.exp(-deltaY * 0.01)`; non-ctrl = pan by `(deltaX, deltaY)`. This is the right mapping for BOTH trackpad two-finger swipe AND mouse wheel users — the alternate "wheel zooms" approach fights trackpad gestures. Wheel handler MUST register with `{passive: false}` AND call `preventDefault()` to stop browser page scroll. Wrapper needs `touchAction: "none"` for proper gesture handling.

- **Next 16 / React 19 lint blocks ref-writes during render.** `viewRef.current = view` directly in the function body fails `react-hooks/refs` ("Cannot update ref during render"). Fix: move the assignment inside `useEffect(() => { ref.current = x; }, [x])`. Caught by eslint, NOT by tsc. Adds a microtask delay to ref freshness, but for the "current snapshot for event handlers" use case that's fine — event handlers fire after the commit.

- **Click semantics on artifact nodes are now metadata-first.** Plain click on an artifact node sets `selectedUri` (DetailPanel opens) but does NOT call `setViewerUri` — opening the doc viewer requires a deliberate second click on DetailPanel's primary "Open" button (`DetailPanel.tsx:83-90`). Protects against accidental viewer-loads when graph-browsing. Alt-click on a pinned node still releases the pin (unchanged).

- **`workspace_type` pivot is now applied in the Uploads view.** Personal vaults read "Space" not "Department" in: field label, select prompt, "+ New …" option, custom-input placeholder (`inbox, notes, drafts, projects, reading` vs `engineering, sales, legal`), folder placeholder, drop-zone empty state, the URI-preview prefix hint. Storage layer untouched — the variable is still called `dept`, the URI segment is still `ctx://{ws}/{dept}/{...}` because the daemon doesn't care what the segment is called downstream. The pivot is now applied across Sidebar, WorkspaceView header, DepartmentsTree, FilesView placeholder, ChatPanel suggestions, AND Uploads.

- **Toolbar pattern in GraphView.** Fit + Reset buttons live in the top-right toolbar alongside Expand all / Collapse all. Fit computes a bbox of visible nodes (+padding for labels) and picks `scale = min(w/bboxW, h/bboxH) * 0.9` clamped to [0.2, 3]. Bottom-right hint chip reads `space-drag pan · ⌘-wheel zoom · pinch` using `--legend-bg + backdrop-filter` for the same glassy look as the edge legend. Reset disables when `tx===0 && ty===0 && scale===1`.

- **Plan-then-code rhythm worked well.** `docs/PLAN_graph_canvas.md` carried three explicit open questions (persist viewport / trackpad pan / pinch in v1). User answered "yes" to all three in one message, then I implemented in one pass. No mid-flight scope creep. Pattern worth repeating for UX-heavy changes.

### 2026-05-13 | claude — Operator ↔ CV integration matured (later session)

Continuation of the day. Almost all work happened in `/root/agentpattern/`; the only CV-side artifact was the connection doc at `docs/CV_OPERATOR_CONNECTION.md`. Worth carrying back to CV-side because the discoveries about catalog response shapes and operator attribution affect any external HTTP consumer of CV.

**Integration arc shipped** (multi-commit in agentpattern):
- Multi-workspace connect — `config.workspaces[]` array per user, mints one cv_xxx per selected workspace via `Promise.allSettled` with fail-the-whole-call semantics. Legacy single-workspace docs migrate via read-time shim in `loadContextVaultConfig` (no Firestore mutation; next reconnect rewrites).
- Per-operator identity in CV — `actor_id = operatorId` (the DO's `op-{ts36}-{rnd6}` id is already valid as a CV actor_id; no slugging). `display_name = operatorName`, which CV's `upsertMember` writes through to the workspace `members/{actor_id}` doc. Result: the operator shows up in Team Members under its real name, and every read/write hits provenance with `actor_id = operatorId`.
- Five tools: `cv_workspaces`, `cv_search`, `cv_read`, `cv_list`, `cv_push`. All accept optional `workspace_id`; `resolveAuth` tries exact id match, then case-insensitive name match. Single-workspace users get auto-resolution.
- System prompt in `app/api/agent/route.ts` injects: "You ({operatorName}) have access to N workspace(s). Your reads and writes are attributed to you in CV provenance. — {workspace_name} — workspace_id: {id} — {scope}." Leading with the human name was crucial — without it the LLM has no way to map "Metis Analytics" → `ws-mngwr1n8-uhqfgq`.

**CV-side catalog shapes that bit me (HTTP-consumer perspective).** These are typed in CV's internal callers, so the field-name drift is invisible from inside CV. External HTTP consumers like agentpattern's tools see only JSON — and any drift between in-process types and HTTP-serialized field names is a silent bug:
- `GET /api/cv/catalog` → `{departments: [{name, artifact_count}], …}`. It's `name`, NOT `dept`. I had `d.dept` → tool output `📁 undefined/` → operator concluded "no real structure".
- `GET /api/cv/catalog/dept/:dept` → `{folders, artifacts}`. `folders` at this level.
- `GET /api/cv/catalog/folder/:path` → `{subfolders, artifacts}`. `subfolders` at folder depth — NOT `folders`. Reading only `folders` made nested artifacts invisible past depth 1.
- `GET /api/cv/artifacts?uri=` → `{artifact: {…}, version: {…}, content, extracted}`. NESTED objects, not flat. Reading `data.uri` returned undefined; needed `data.artifact.uri`.
- The CV-side MetisOS chat (`proto/src/routes/chat.ts`) is structurally immune because it calls `buildWorkspaceCatalog` / `buildDeptCatalog` directly in-process with TypeScript types. Only HTTP-consumer code is at risk.

**LLM tool-selection is description-driven, not runtime-driven (the real "Context Vault is disconnected" story).** Production logs showed `cv_list → cv_list → cv_search → give up` for "read the doc" — Titan was NEVER calling cv_read. The runtime was perfect; the descriptions were poisoning the choice:
- `cv_read` description: "Use AFTER cv_search to fetch the contents of a relevant hit." → trained the LLM to always search first. When cv_search returned 0 hits, no fallback to cv_read on the URI cv_list had already surfaced.
- `cv_search` description: "Use this BEFORE answering when the user asks about company-specific information." → dominated cv_read entirely; "find and read a doc" became "search regardless of cv_list output."
- Fix that finally cracked it: **inline output hints next to the data**. Appending `"Each 📄 line above is a complete artifact URI. To fetch the content, call cv_read with that URI — no cv_search step needed."` to cv_list output flipped the sequence to `cv_list → cv_list → cv_read → (404 recovery via cv_search) → cv_read`. Output hints win over schema descriptions when they're right at the decision point.

**LLM error-message paraphrasing was masking everything.** Tools returning `"Search failed (500): …"` got summarized by the LLM as "Context Vault is disconnected" — even when the connection was fine. Two-part fix:
- Every transport error leads with "Context Vault IS connected — this is a <search/read/list/write>-side error, not a connection issue."
- The literal "not connected" wording is reserved ONLY for `notConnectedResult` (genuine no-connector case).
- The LLM stopped paraphrasing once the error explicitly contradicted the "disconnected" narrative.

**agentpattern production debug flow (gold for next time):**
- PM2 process `metisos` runs `.next/standalone/server.js` (cwd `/root/agentpattern`). Deploys: `git push origin main` → GH Actions CI (`gh run list`) → GitHub webhook → server's `deploy-webhook.py` → rebuild + `pm2 restart`. Fully automatic, ~2.5min from push to live.
- After a push, **verify the bundle actually shipped** with `grep "<unique-string-from-your-edit>" /root/agentpattern/.next/server/chunks/*.js`. Multiple times today I assumed an issue was a code bug when the build hadn't yet rolled.
- Live tool-sequence diagnostics: `pm2 logs metisos --lines N --nostream --raw | grep -E "AgentLoop|cv_"` shows `Iteration 1: [cv_list]`, etc. — exactly which tools the agent picked. THIS is what cracked the cv_read mystery. Without it I would've kept "fixing" runtime bugs that didn't exist.

**Defense-in-depth on the connector doc shape.** The `Cannot read properties of undefined (reading 'length')` crash came from an unsafe cast in `loadContextVaultConfig`. Hardened:
- `loadContextVaultConfig` returns null if the doc isn't legacy AND doesn't have a `workspaces` array.
- `loadWorkspaces` in tools/contextvault.ts double-checks `Array.isArray(cfg.workspaces)`.
- System-prompt block guards too. A doc in any partial/mid-migration shape now degrades to "not connected, reconnect" instead of crashing.

**One unfinished v2:** today's model is 1 operator per user, so `connectors/{uid}__contextvault` works. When agentpattern supports multiple operators per user, this becomes `connectors/{uid}__{operatorId}__contextvault`, and the agent runtime needs `operatorId` threaded into `ExecuteToolContext` (today only `userId` is there). The schema change is small; the runtime threading is the actual work.

### 2026-05-18 | claude — StorageProvider + Mongo cloud + semantic layer (end-to-end)

Shipped the full dual-backend architecture in one session. Plan + status + runbook docs at `docs/PLAN_storage_provider_and_semantic_layer.md` / `STATUS_*` / `RUNBOOK_cloud_ops.md`. Code committed in `e41580b` on main. Module: `.rosetta/modules/storage-provider.md`.

**Discoveries worth carrying forward (non-obvious):**

- **Atlas Vector Search has a per-tier FTS-index quota.** The shared Meridian M0 cluster was full. Trying to create a 4th vector index fails with `"The maximum number of FTS indexes has been reached for this instance size"`. We pivoted to in-process cosine over `embedding: number[]` arrays. For ~100k vectors this is <100ms; the entire vector code path is isolated to `runVector()` in `proto/src/storage/mongo/hybrid.ts` for trivial future swap to hnswlib-node or Qdrant.

- **`$meta: textScore` is finicky in Mongo aggregation.** I burned a debug cycle trying the `$match → $addFields {score: $meta textScore} → $sort` aggregation form which silently returned 0 hits. The reliable form is `find(filter, { projection: { score: { $meta: "textScore" } } }).sort({ score: { $meta: "textScore" } })` — see the keyword lane in `hybrid.ts:runKeyword`. Use find() not aggregation for $text.

- **Mongo `$text` index needs the searched field actually populated.** Mongo's text index on `versions.text_extract` only matches if `text_extract` is non-null. The original commitWrite path left text_extract null for `text/*` uploads (extract.ts handles only binary formats). Default text_extract to the raw UTF-8 content for `text/*` mime types in both providers — without this, keyword search misses body content entirely and finds only headline/first_paragraph hits.

- **Mongo lacks AUTOINCREMENT.** Use a `counters` collection keyed `{workspace_id}:{name}` with `findOneAndUpdate({_id}, {$inc: {seq:1}}, {upsert: true, returnDocument: "after"})`. See `MongoStorageProvider.nextSeq`. Used for `provenance.prov_id`, `grants.grant_id`, `agent_invocations.invocation_id` — anywhere the SQLite schema relies on `INTEGER PRIMARY KEY AUTOINCREMENT`.

- **Mongo password URL encoding.** `H.5DhsBR@hE25i_` has an `@` which breaks the `mongodb+srv://user:pass@host/...` URI parser. Encode `@` as `%40` in `MONGODB_URI`. Meridian's raw URI in their `.env.local` is technically malformed but their driver happens to handle it; CV's encoded version is the right form.

- **Workspace-scoped actors broke the auth flow.** SQLite had global actors (one row per uid). Mongo has per-workspace actors. The old `authMiddleware` did `INSERT OR IGNORE INTO actors` immediately on token verification — but it didn't know the workspace yet. Fix: move the actor bootstrap to `orgMiddleware` (which knows the workspace) and call `req.storage.upsertActor(orgId, ...)`. The auth middleware just verifies the bearer now. Result: `req.auth.uid` is set after auth; `req.storage.getActor(orgId, uid)` returns the actor after org middleware. SQLite mode silently ignores the workspaceId arg (actors are global there); Mongo mode actually filters. Known asymmetry.

- **Test providers for HTTP smoke without Firebase.** `AUTH_PROVIDER=test` accepts `Bearer test:<uid>[:<orgId>]`. `ORG_PROVIDER=test` treats every caller as the owner of every workspace they request. Wires up the daemon for in-process HTTP tests. Gated only by env value — DO NOT set in any production env file. Files `proto/src/auth/test_provider.ts` + `proto/src/org/test_provider.ts`.

- **TestOrgProvider trick: per-request owner uid.** The middleware's owner check compares `req.auth.uid` to `req.org.userId`. To make owner-only routes pass for any test caller, `TestOrgProvider` stashes the most recent `uid` from `isMember`/`getMemberRole` calls and echoes it as `org.userId` from `getOrg`. Lets `PUT /folders/metadata/:path` (owner-only) succeed without per-test scaffolding.

- **Daemon stays put for v1 even though we built for cloud.** Stateless daemon design (all state in Atlas + filesystem blobs) means `STORAGE_PROVIDER=mongo` works on THIS machine just fine. No need to migrate compute to the GCloud VM until traffic justifies it — and when that day comes, it's `git pull` + DNS flip, zero state migration. The "big VM" is kept warm, not deployed to.

- **Three smoke suites, each tests a different layer:** `mongo-e2e-smoke.ts` (StorageProvider methods directly, 18/18), `daemon-mongo-smoke.ts` (HTTP layer against Mongo, 17/17), `daemon-sqlite-smoke.ts` (HTTP layer against SQLite, 9/9 regression). Together they prove: provider correctness + cloud HTTP correctness + self-host unbroken. Run all three before any storage-touching PR ships.

- **Mongo cleanup pattern in smoke scripts.** Drop collections before the test run, NOT after — if a previous run crashed midway, cleanup-on-exit never executed. `for (const c of [...]) try { await db.collection(c).drop() } catch {}` at the top of `main()` makes runs idempotent without affecting other workspaces (the smoke uses dedicated `ws-smoke-*` IDs that don't collide with real data).

- **Rich types crossing the Collection boundary need careful casting.** Mongo driver's `Collection<T>` isn't covariant. When `hybrid.ts` accepts a `Collection<Document>` but the provider passes `Collection<VersionDoc>`, you need `as unknown as Parameters<typeof hybridSearch>[1]` at the call site. Don't fight it — the boundary cast is cheaper than the alternative (every helper specialized on the full doc type).

### 2026-05-27 | codex — Vertex Gemini chat migration

Context Vault chat now uses Google Vertex AI through `@google/genai`, aligned with the main MetisOS platform. Defaults are `USE_VERTEX_AI=true`, project `metisos-prod`, location `global`, model `gemini-3.1-pro-preview`. The implementation plan is `docs/PLAN_vertex_gemini_chat.md`.

Important carry-forward:

- `proto/src/routes/chat.ts` is still the only daemon chat route and still uses `req.storage` for every tool. Actor identity remains `metisos`; provenance behavior is unchanged.
- Anthropic prompt caching was removed from this route. The public `/chat` response still returns the old `usage` object shape for frontend compatibility; Gemini usage maps `promptTokenCount` → `input_tokens` and `candidatesTokenCount` → `output_tokens`.
- Gemini tool calls use `functionDeclarations` and tool results use `functionResponse`. Preserve `response.candidates[0].content` when appending model turns so Gemini function-call metadata stays intact across tool-loop iterations.
- `GEMINI_API_KEY` is only for `USE_VERTEX_AI=false` local/API-key mode. Production should use Vertex credentials on `metisos-prod`.

### 2026-07-23 | claude

- **New client-facing doc: `docs/GUIDE_local_vault.md`** — full walkthrough of creating a local-only vault (`cv init` → push/watch → `cv mcp` + HTTP agent keys → perms → ops/troubleshooting). Written because no such guide existed: `cli/README.md` is a 51-line quick-start, and `docs/SELFHOST.md` documents the OLD Firebase-dependent Docker path, not local mode. Verified against CLI source (`cli/src/commands/{init,agent,mcp}.ts`, `proto/src/org/local.ts`, `server.ts` route mounts). The pre-existing `cv watch` update-path bug (PUT path-style URI vs `?uri=` query, flagged 2026-06-23) is documented there as a known limitation — remove that section when the bug is fixed.

### 2026-07-26 | claude — fresh-install smoke of published @metisos/contextvault 0.5.0: 3 real bugs

Clean `npm i -g @metisos/contextvault` into an isolated prefix + HOME, then ran the local-vault flow end-to-end. Repo main is pushed (origin/main == main) and npm versions match the repo (cli 0.5.0, daemon 0.2.0, client 0.6.0) — but "published" ≠ "working":

1. **`cv init` fails on every fresh install** with `daemon_not_found`. `resolveDaemonBin` does `createRequire(...).resolve("contextvault-daemon/package.json")`, but the daemon's `exports` map (`"./*": "./dist/*.js"`) doesn't expose `./package.json` → MODULE_NOT_FOUND (tries `dist/package.json.js`) → falls through to in-repo dev paths → null. Never caught because every prior e2e ran inside this repo where the dev fallback paths exist. Fix options: add `"./package.json": "./package.json"` to proto exports (daemon republish) or resolve `"contextvault-daemon"` bare (→ dist/index.js, which IS the bin; CLI republish). Workaround: `CONTEXTVAULT_DAEMON_BIN`.
2. **`cv cat` always 404s** — cat.ts sends `/api/cv/artifacts/<encoded-uri>` (URI in PATH) but the daemon only reads `?uri=` query. Same bug family: push.ts update path (`--force` after 409), push-folder.ts update path, and the already-known watch PUT (2026-06-23). Creating NEW artifacts works; every UPDATE/READ-via-CLI path that embeds the URI in the path is broken. The 2026-06-24 e2e (`init→whoami→push→ls→agent→stop`) never exercised cat/update — that's how it slipped.
3. **Agent HTTP without `X-Org-Id: local` → `org_not_found: ws-demo-acme`.** Org middleware resolves org from query/header → user's own org → `RCOM_DEMO_ORG_ID` default, and never falls back to the API key's bound `req.auth.orgId`. LocalOrgProvider.getOrgsForUser would return the local ws, but for api_key auth the flow hits the demo default first(?) — verified empirically: with the header it works, without it 404s. Worse: the example curl that `cv agent register` prints omits the header, so the first thing a new user copy-pastes fails. Candidate daemon fix: use `req.auth.orgId` as fallback before `defaultOrgId`.
4. Cosmetic: `cv push` prints "undefined bytes"; push slug keeps the file extension (`ctx://local/notes/test.md`).

Verified WORKING from the published package (with workarounds): init/daemon boot, health, push (create), ls, search (keyword), agent register, agent perms JSON (defaults exactly read/create/update_own), agent HTTP read+create with the org header, artifacts GET `?uri=`. `docs/GUIDE_local_vault.md` updated 2026-07-26 with the workarounds — strip those callouts when fixed versions publish.

### 2026-07-26 | claude — SQLite semantic search (schema V8) + v0.5.0 bug-fix release 0.3.0/0.6.0

Executed `docs/PLAN_sqlite_semantic_search.md` end-to-end. Local vaults now have hybrid retrieval parity with the Mongo path.

**Semantic layer (daemon 0.3.0):** V8 migration adds `versions.embedding` (768-dim Float32 LE BLOB) + `semantic_text` (staleness check). New `proto/src/storage/sqlite/semantic.ts` — blob codec, the shared doc-text recipe (`name+headline+first_paragraph`, MUST match the Mongo backfill), and `EmbedQueue` (async post-commit, batches of 16, self-disables after 3 consecutive failures → keyword-only). `storage/rrf.ts` is the shared RRF(k=60) fusion module (cloud's hybrid.ts should converge on it). Provider search: keyword unchanged, vector = query embed + in-process cosine over head versions, hybrid = RRF, permission filter AFTER fusion. `supportsVector()` duck-typed hook lets routes/search.ts report the mode that actually ran (route's old force-degrade for sqlite is GONE). Embeddings default ON (`EMBED_BACKEND=nomic`, lazy model load); `EMBED_BACKEND=test` = deterministic FNV-hash bag-of-words vectors for CI. Auto-backfill on daemon boot (index.ts, 2s delay, unref'd); manual script `proto/scripts/backfill-embeddings.ts` is now the SQLITE one (Mongo variant moved to `cloud/scripts/backfill-embeddings-mongo.ts`; `daemon-mongo-smoke.ts` also moved to cloud/ — it imports mongodb, which OSS proto doesn't ship: both were split leftovers).

**v0.5.0 bug fixes (CLI 0.6.0):** (1) `resolveDaemonBin` resolves bare `"contextvault-daemon"` (exports "." → dist/index.js = the bin); daemon exports map also gained `"./package.json"`. (2) cat/push--force/push-folder/watch all use `?uri=` query now (daemon has NO path-param artifact route); cat also read a response shape that never existed (`version.content` → top-level `content`). (3) org middleware falls back to the API key's bound `req.auth.orgId` BEFORE defaultOrgId — agents no longer need X-Org-Id. (4) push read `artifact.byte_count` (nonexistent) → `version.content_bytes`; POST returns `{artifact,version,...}`, PUT returns `{uri,version,...}` (no artifact!).

**Release gate that must never be skipped again:** `bash cli/scripts/fresh-install-smoke.sh` — builds, packs all three packages, installs the TARBALLS into an isolated prefix+HOME (npm overrides pin unpublished companions), and exercises every fixed bug + the V8 lane + MCP. First run caught its own lesson: pack without rebuild shipped a stale dist. The 0.5.0 breakage happened precisely because all e2e ran inside the repo where dev fallbacks mask packaging bugs.

**Verified:** unit 32/32 (8 new semantic tests incl. permission-after-fusion + backfill), local smoke 14/14 (2 new hybrid steps), sqlite smoke 9/9 (stale "hybrid degrades" assertion updated — it now asserts hybrid WORKS), mongo HTTP 17/17 + mongo e2e 18/18 vs live Atlas (cloud plugin rebuilt), fresh-install smoke 11/11, tsc clean ×3. Note: `proto` npm test script glob was broken (`dist/**/*.test.js` never matched) → now `node --test dist`; unit tests had silently not been running via npm test.

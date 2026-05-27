# Agent Notes

Learnings from AI coding agents working in this codebase. Humans review periodically and promote valuable insights to ROSETTA.md or module files.

## Review Status

- Last human review: 2026-05-09
- Entries since last review: 3 (Phase 4 dashboard, Phase 5 chat, PRs A–F)

---

<!-- AGENTS: Append new entries below. Do not edit existing entries. -->
<!-- Format: ### YYYY-MM-DD | agent-name -->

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

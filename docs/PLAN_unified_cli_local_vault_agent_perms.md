# PLAN — Granular Agent Permissions + Local Vault + Unified Human/Agent CLI

> Status: **SHIPPED (working tree, uncommitted) 2026-06-23** — all four phases done. Verification: tsc clean (proto + client); 23 unit tests; daemon smokes local 12/12, sqlite 9/9, mongo-e2e 18/18, mongo-HTTP 17/17; CLI local flow verified end-to-end. Tactical deviations + a pre-existing `cv watch` PUT-path bug recorded in `.rosetta/notes.md` (2026-06-23 entry). The `hybrid.ts` / `create-vector-index.mjs` vector WIP was left untouched per §5.
> Original status: **APPROVED 2026-06-22 — in execution**
> Answers locked: OQ1 = open-localhost (owner trusted on localhost); OQ2 = delete-propagation goes on the roadmap (out of scope this pass); OQ3 = `cv init` (local) / `cv login` (cloud). D1 & D2 stand.
> Author: claude (Opus 4.8)
> Date: 2026-06-22
> Supersedes nothing. Sits on top of the shipped StorageProvider/Mongo work (`e41580b`) and the existing `client/` CLI (v0.4.0).

---

## 0. What this plan delivers

Five things, in dependency order:

1. **(Pre-req fix) Agents can no longer edit human documents.** Today any agent with a workspace grant can overwrite (new version of), delete, or move *any* artifact. We change the default agent policy to **create new + revise their own docs only** — no editing others' docs, no delete, no move.
2. **The policy is editable, not hardcoded.** We express it in the permission model (granular write ops + a default agent grant set) so it can be tuned per-agent.
3. **Settings to edit agent permissions — in the web platform AND in the CLI.** A human can grant/revoke each capability per agent from the dashboard or from `cv`.
4. **Local-only vault mode.** A user can run a vault entirely on their own machine — no cloud, no login — and their local agents can still authenticate and use it.
5. **One unified `cv` CLI** that is *local-or-cloud* and *human-or-agent friendly*: a polished welcome/onboarding screen, an interactive dropdown menu for humans, and `--json`/`--quiet`/flag-driven output for agents. Cloud mode logs in with the existing browser device-flow (magic-link style); local mode needs no login. The "local listener" that syncs files on your drive to the cloud vault is the existing `cv watch`, hardened into a first-class background sync.

---

## 1. Decisions

### Locked (your call)
- **Agent write policy = "create + revise-own."** Agents may create brand-new artifacts and add new versions to artifacts *they authored*. They may **not** modify human/other-agent docs, **not** delete, **not** move. This is the **default**, overridable per-agent via settings.

### Defaults I'm assuming (please veto on review if wrong)
- **D1 — Local trust model: open-localhost + scoped agent tokens.** In local mode the human owner has full access on `localhost` with no login. Agents still authenticate with locally-minted `cv_` tokens (stored in local SQLite) so their writes are attributed and the create+revise-own rule applies to them. Rationale: matches "these are my files on my machine"; zero-friction for the owner; agents stay governed.
- **D2 — Cloud sign-in: reuse the existing browser device-flow.** `cv login` already opens a browser, you sign in (Firebase Google/email), and the CLI polls for a token — this *is* the Claude Code pattern. We polish the UX rather than build a new auth backend. A true email-link (`--email you@co.com` → click inbox link) is noted as **optional future work**, not in this plan.

---

## 2. Current state (grounded in code)

- **CLI moved since ROSETTA was last updated.** The live CLI is `client/` (package `contextvault-client` **v0.4.0**, bin `cv`) and now ships a typed SDK alongside the binary — *not* the `cli/` (`contextvault-cli` v0.1.0) that ROSETTA documents. Commands today: `login, logout, whoami, workspaces, use, ls, cat, push, push-folder, watch, agent register|list, daemon start, menu`. **Doc-hygiene task: update ROSETTA + the cli module to point at `client/`.**
- **`cv watch` already does incremental local→vault sync** (`client/src/cli/commands/watch.ts`): chokidar live-watch, mtime+SHA-256 state at `~/.contextvault/watch/<ws>/<hash>.state.json`, 4-way concurrency, `--once/--dry-run/--force/--to`. This is the "local listener" — it needs hardening, not invention.
- **Daemon provider abstractions exist** (`AuthProvider` firebase|null|test, `OrgProvider` firestore|null|test, `StorageProvider` sqlite|mongo). Adding a local mode = two new providers + one SQLite table, no core routing changes.
- **Permissions are single-`write`-op today.** `Operation = read | write | suggest | approve | admin | edge_write | move_out | move_in` (`proto/src/types.ts:50`). `can(actor, uri, op)` (`proto/src/permissions.ts:9`) matches grants; a grant's ops satisfy a request if they include the op or `admin`. Humans get an auto-grant of `read,write` on `ctx://{org}/**` (`proto/src/middleware/org.ts:84`); agents get only their apiKey doc's declared `grants[]` (auto-grant skipped). **There is no notion of create-vs-edit.**
- **Write routes** (`proto/src/routes/artifacts.ts`): `POST /` = create (rejects if URI exists), `PUT /?uri=` = new version of existing, `DELETE /?uri=` = soft-delete, `POST /move`. Each calls `can(..., "write")` once.
- **`commitWrite`** distinguishes create vs update by the presence of `WriteRequest.create` (`proto/src/storage/types.ts:256`); the SQLite/Mongo impls already look up `existing` before writing, and return `created_artifact`. So the data needed to enforce "own" already flows through the write path; we additionally need the artifact's **creator** (version-1 `author_id`).
- **⚠️ Working-tree note:** `proto/src/storage/mongo/hybrid.ts` is modified and `proto/scripts/create-vector-index.mjs` is untracked (unrelated vector-search WIP). This plan does **not** touch those; I'll keep my changes isolated and not commit theirs.

---

## 3. The permission model change (foundation for Phases 0 & 1)

We replace the single `write` op (for enforcement purposes) with **granular write-family ops**, keeping `write`/`admin` as supersets for back-compat.

**New `Operation` members:**

| Op | Meaning | Default: human | Default: agent |
|----|---------|----------------|----------------|
| `create` | write a brand-new artifact (URI must not exist) | ✅ (via `write`) | ✅ |
| `update_own` | add a new version to an artifact this actor created | ✅ (via `write`) | ✅ |
| `update_any` | add a new version to ANY artifact (incl. others') | ✅ (via `write`) | ❌ |
| `delete` | soft-delete an artifact | ✅ (via `write`) | ❌ |
| `move` | move/rename an artifact | ✅ (via `write`) | ❌ |

**Back-compat rule (no migration needed for humans):** in `can()`, a grant whose ops include `write` (or `admin`) satisfies *any* write-family op. So the existing human auto-grant `read,write` keeps full access unchanged. Only **agents** — whose grants we now default to `read,create,update_own` — feel the restriction.

**Enforcement points** (`proto/src/routes/artifacts.ts`):
- `POST /` → `can(..., "create")`.
- `PUT /` → allow if `can(..., "update_any")`; else allow if `can(..., "update_own")` **and** caller is the artifact's creator; else `403 agents_cannot_edit_others`.
- `DELETE /` → `can(..., "delete")`.
- `POST /move` → `can(..., "move")` on both URIs.

**"Creator" lookup:** add `getArtifactCreator(workspaceId, uri): Promise<string | null>` to `StorageProvider` (returns version-1 `author_id`), implemented in both `sqlite/provider.ts` and `mongo/provider.ts`. The PUT handler uses it for the `update_own` ownership test. (Alternative considered: stash creator on the artifact row — rejected as a wider schema change; version-1 lookup is cheap and read-only.)

**Default agent grant set** lives in one place so settings can read/modify it: `read, create, update_own` on the agent's `artifact_pattern` (today usually `ctx://{org}/**`). Defined where API-key grants are projected (`proto/src/auth/apikey.ts:projectGrants`) and where `cv agent register` mints the apiKey doc.

**Both backends.** `can()` exists in `proto/src/permissions.ts` (SQLite) and in `MongoStorageProvider`. Both get the superset rule + the new ops. Smoke suites (`mongo-e2e-smoke`, `daemon-mongo-smoke`, `daemon-sqlite-smoke`) get new assertions.

---

## Phase 0 — Agent write-policy fix *(the pre-req — ships first)*

**Goal:** agents stop being able to edit/delete/move others' docs, by default.

**Work:**
1. Add `create, update_own, update_any, delete, move` to `Operation` (`proto/src/types.ts`).
2. `can()` superset rule (`write`/`admin` ⊇ write-family) in `permissions.ts` **and** `MongoStorageProvider`.
3. `getArtifactCreator()` on `StorageProvider` + both impls.
4. Rewrite the four checkpoints in `routes/artifacts.ts` per §3.
5. Default agent grant `read,create,update_own` in `projectGrants` + `cv agent register`.
6. Keep human auto-grant `read,write` untouched.

**Verification:**
- New cases in all three smoke suites: agent create ✅, agent revise-own ✅, agent PUT human doc → 403, agent DELETE → 403, agent move → 403, human all ✅.
- A focused `permissions.test.ts` for the superset + ownership logic.
- `tsc --noEmit` + lint clean on `proto/`.

---

## Phase 1 — Edit agent permissions: platform + CLI *(first-class requirement)*

**Goal:** a human can view and change each agent's capabilities from the dashboard **and** from `cv`.

### 1a. Daemon API
- `GET /agents/:actorId/permissions` → `{ actor_id, name, type, pattern, capabilities: {create, update_own, update_any, delete, move, read} }` (derived from the agent's grants).
- `PATCH /agents/:actorId/permissions` → body `{ capabilities, pattern? }`. Owner-only (role check via org middleware). Writes through to the durable source and re-projects:
  - **Cloud:** update the Firestore `apiKeys/{id}.grants[]` (web side has firebase-admin) and re-`projectGrants` so the change is live without re-issuing the token.
  - **Local:** update the local `api_keys` row (see Phase 2).
- Reuses existing `/agents` listing (`proto/src/routes/workers.ts`).

### 1b. Web platform (`proto/web`)
- Extend the existing admin **Permissions/ApiKeys** area (`components/dashboard/admin/{Permissions,ApiKeys}Tab.tsx`) with a per-agent **capability editor**: toggles for Create / Revise own / Revise any / Delete / Move, plus the read/write URI scope (`artifact_pattern`). Save → `PATCH /api/cv/agents/:id/permissions`.
- Clear copy: "Revise any" and "Delete/Move" carry a warning ("lets this agent change documents it didn't create").
- Respects existing token/Firebase-vs-`cv_` proxy auth at `/api/cv/*`.

### 1c. CLI (`client/src/cli`)
- `cv agent perms <actor_id>` — **human mode:** interactive `@inquirer/prompts` checkbox of capabilities (pre-checked from current state) + scope input. **agent/script mode:** `cv agent perms <actor_id> --allow create,update_own --deny delete,move --scope 'ctx://ws/**' --json`.
- `cv agent list` extended to show a capability summary column; `--json` emits the structured grant set.

**Verification:** round-trip test (set via CLI → read via API → reflected in web → enforced by Phase 0 checks). Owner-only enforcement verified (non-owner → 403).

---

## Phase 2 — Local-only vault mode (no cloud, no login)

**Goal:** `cv init` creates a vault on the user's machine that runs without Firebase/Firestore; local agents authenticate against it.

**New daemon components (~180 LOC, per investigation):**
1. **`LocalAuthProvider`** (`proto/src/auth/local.ts`, `AUTH_PROVIDER=local`): owner requests on localhost resolve to a single implicit human identity (`uid: "local-owner"`); `Bearer cv_*` falls through to the API-key path. (D1: open-localhost.)
2. **`LocalOrgProvider`** (`proto/src/org/local.ts`, `ORG_PROVIDER=local`): one implicit workspace (id from `RCOM_LOCAL_WS`, default `local`); the local owner is `owner`; no Firestore.
3. **Local API-key store** — new SQLite table `api_keys` (V8 migration in `proto/src/db.ts`: `hashed_token, actor_id, member_type, name, grants(JSON), revoked, expires_at, created_at`) + a SQLite verification branch so `cv_` tokens validate locally instead of via Firestore. This is also what Phase 1's local `PATCH` edits.
4. Factory wiring for the new `local` cases (`auth/factory.ts`, `org/factory.ts`).

**Storage/FUSE/peer/provenance:** unchanged — SQLite backend, FUSE, peer-sync, **and provenance** are already cloud-free. **Provenance MUST be fully available in local mode** (recording on every read/write + the `/provenance` route + the dashboard Provenance view). It is pure `StorageProvider` (`recordProvenance`/`listProvenance` → SQLite `provenance` table), so it works through `req.storage` with no Firestore. Acceptance: verify provenance rows are written for local reads/writes, the `/provenance` route returns them, org-scoping `LIKE ctx://local/%` holds under `LocalOrgProvider`, and the web Provenance view renders against a local daemon.

**CLI:**
- `cv init [path]` — scaffolds a local vault: picks `RCOM_ROOT`, starts the daemon with `STORAGE_PROVIDER=sqlite AUTH_PROVIDER=local ORG_PROVIDER=local`, records a `local` profile in CLI config. No browser, no login.
- `cv agent register` in local mode writes the key to the local `api_keys` table (token file still emitted for the agent to use).

**Verification:** new `daemon-local-smoke.ts` — boot daemon in local mode, create/list/read artifacts, register a local agent, confirm Phase-0 policy holds locally, **assert provenance is recorded and `/provenance` returns the rows**, all with **no Firebase env set**. Confirms the daemon never reaches for Firestore in this mode.

---

## Phase 3 — Unified CLI: modes, welcome screen, agent-friendliness, local listener

**Goal:** one `cv` that is local-or-cloud and human-or-agent friendly.

### 3a. Profiles / modes
- CLI config (`~/.contextvault/`) gains **profiles**: `local` (points at local daemon, no auth) and one-or-more `cloud` workspaces (existing credential store). `cv use` switches the active profile/workspace across both kinds. Commands (`ls/cat/push/watch/...`) are mode-agnostic — they target whatever the active profile points at.

### 3b. Welcome + onboarding
- Polished banner (extend `lib/banner.ts`). `cv` with no args → welcome panel + the existing dropdown menu.
- **First-run onboarding:** if no profiles exist, offer two paths — **"Create a local vault"** (`cv init`) or **"Connect to the cloud"** (`cv login` device-flow). Short, friendly, arrow-key driven.

### 3c. Agent-friendly output
- Global `--json` and `--quiet` on every command; honor `CONTEXTVAULT_JSON=1` / `CONTEXTVAULT_QUIET=1` env. JSON shape is stable and documented (e.g. push → `{ ok, uri, version, bytes, deduped }`; ls → arrays of typed records). Suppress banner/colors/prompts in quiet/json mode. Stable non-zero exit codes on failure.
- Document an "agent mode" recipe in the CLI README + the dashboard SDK tab.

### 3d. Local listener (cloud sync), hardened
- Promote `cv watch` to a first-class **sync listener**: `cv watch <dir> --to <vault-path>` keeps working; add `cv watch list` (show active/registered watches) and `cv watch stop`. Optional `--background` to detach (writes a small supervisor record under `~/.contextvault/watch/`). Surface a clear "syncing N files… / idle" status line. Honor `--json` for agent consumption. Delete-handling stays out of scope (documented) unless you want it — see Open Questions.

**Verification:** scripted (non-interactive) runs of every command with `--json` parsed by a test; first-run onboarding manual walkthrough; `cv watch` against both a local vault and a cloud workspace; typecheck/lint clean on `client/`.

---

## 4. Sequencing & "done" definition

Run in order; each phase is independently shippable:

1. **Phase 0** (policy fix) — *highest priority, lands first.*
2. **Phase 1** (edit-permissions UI: API → web → CLI).
3. **Phase 2** (local mode).
4. **Phase 3** (unified CLI/welcome/agent-friendly/listener).

Per your standing preference, once you approve I execute all phases in one session, making tactical calls inline, and report smoke results at the end. I'll also update ROSETTA (CLI moved to `client/`, new ops, local mode) and append a notes entry.

---

## 5. Out of scope (call it out so we agree)
- Email magic-link login (device-flow only — D2).
- Local delete-propagation in `cv watch` (additive sync only, as today).
- Mongo Change Streams / multi-instance HA.
- Multi-user local vaults / local RBAC beyond owner+agents (D1 assumes single owner).
- The in-flight `hybrid.ts` / vector-index WIP in the working tree — untouched.

## 6. Risks
- **Back-compat of the op change.** Mitigated by the `write`⊇write-family superset rule; humans' existing grants are unaffected. Smoke suites assert this explicitly.
- **Two sources of grant truth in cloud** (Firestore apiKey doc + projected SQLite grants). Phase 1 `PATCH` must write the doc *and* re-project; we add a test that a permission change takes effect on the next request without re-issuing the token.
- **Provider parity.** Every new op/method must land in *both* SQLite and Mongo `can()`/storage. Enforced by running all three smoke suites before declaring done.
- **Local API-key store divergence** from the Firestore shape. We mirror the same fields so Phase-1 editing is identical across modes.

## 7. Open questions for you
- **OQ1:** In local mode, OK that anything running on `localhost` acts as the owner (D1)? Or do you want even the owner to hold a token (the stricter option)?
- **OQ2:** Should `cv watch` eventually propagate local *deletes* to the vault (soft-delete), or stay additive-only forever? (Out of scope now; want it on the roadmap?)
- **OQ3:** Naming — `cv init` for "make a local vault" and `cv login` for "connect to cloud" OK? Or do you prefer `cv vault create` / `cv connect`?

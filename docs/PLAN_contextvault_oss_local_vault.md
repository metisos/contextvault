# PLAN — Context Vault, Open Source (local-first CLI any AI agent can use)

> Status: **SHIPPED (working tree, uncommitted) 2026-06-24.** Phases A+B+C done & verified.
> The OSS package contains NO cloud code — Firebase/Mongo/Vertex are extracted into a separate
> `contextvault-cloud` plugin (loaded via a dynamic-import seam). Verification: OSS daemon
> runs local mode with firebase-admin/mongodb/genai **uninstalled** (local 12/12, sqlite 9/9,
> unit 23/23, dist proven cloud-free); cloud parity intact (daemon-mongo 17/17 + mongo-e2e
> 18/18 via the plugin vs live Atlas); new `contextvault` CLI (bin `cv`) e2e-verified; `cv mcp`
> MCP server 6/6 via a real MCP client; tsc clean on all four packages. D (READMEs done for the
> CLI; standalone-repo extraction) remains as follow-up. Phase-D npm publish NOT done (needs a
> separate go-ahead). Details in `.rosetta/notes.md` (2026-06-24).
> Author: claude (Opus 4.8) · Date: 2026-06-23
> Builds directly on the local-vault + granular-agent-perms work shipped 2026-06-23
> (`docs/PLAN_unified_cli_local_vault_agent_perms.md`). Sits beside the cloud
> product; does not replace it.

---

## 0. What we're shipping

**Context Vault — Open Source**: an Apache-2.0 CLI (`npm i -g @metisos/contextvault`, bin `cv`)
whose entire pitch is *"create a local context vault any AI agent can use."*

- `cv init` → a real vault on your machine in seconds. No account, no cloud.
- `cv push / ls / cat / search / watch` → fill and browse it.
- `cv agent register` → mint a scoped key so a local agent can read/write it (governed
  by the create+revise-own policy already shipped).
- `cv mcp` → expose the vault over **MCP** so Claude Desktop/Code, Cursor, and any
  MCP client connect natively. Plus the existing HTTP+`cv_` token API for everything else.
- `cv login` → **optional** connect to the hosted Metis cloud. Open core; cloud is a feature.

The engine is the daemon we already have (`proto/`), evolved so it runs **fully local with
zero cloud dependencies loaded**, and so the Metis cloud is just the same engine with cloud
env configured. One daemon, two faces — the long-standing "RCOM + ContextSync = one local
daemon" thesis, made installable.

---

## 1. Package topology (the important decision)

**Four packages.** Three are open source; cloud code lives in its own package and is **never
shipped in the OSS daemon**.

| Package | OSS? | Dir | Role | Bin | Depends on |
|---------|------|-----|------|-----|-----------|
| `contextvault-client` | ✅ | `client/` | **SDK only** (typed client + OpenAPI). Used by app devs, agentpattern, and the daemon's `/openapi.json`. | *(drop the `cv` bin)* | — (leaf) |
| `contextvault-daemon` | ✅ | `proto/` | The **local-first engine — core only**: SQLite + local/null providers, permissions, provenance, routes, MCP. **No Firebase/Mongo/Vertex source at all.** | `contextvault-daemon` (internal) | `contextvault-client` |
| **`contextvault`** | ✅ | new `cli/` (CLI moves out of `client/`) | **The OSS CLI** (`cv`) + MCP launcher. Local + optional cloud login. Apache-2.0. | **`cv`** | `contextvault-daemon`, `contextvault-client` |
| `contextvault-cloud` | ❌ (private/closed) | new `cloud/` | **Cloud plugin**: `FirebaseAuthProvider`, `FirestoreOrgProvider`, `MongoStorageProvider` (+hybrid/safety/blob backends), Firestore api-keys, Vertex `/chat`, GCS blob. Installed only by the Metis cloud deployment. | — | `contextvault-daemon`, cloud deps |

Dependency edges are linear (no cycle): `contextvault → contextvault-daemon → contextvault-client`,
and `contextvault-cloud → contextvault-daemon`. `npm i -g @metisos/contextvault` cleanly pulls the OSS
daemon + SDK; `cv init` finds the daemon via `require.resolve("contextvault-daemon")`.

**The OSS daemon contains no cloud code.** The factory resolves providers by name: built-in
names (`sqlite`, `local`, `null`, `test`) are in-package; cloud names (`mongo`, `firebase`,
`firestore`) are **dynamic-imported from `contextvault-cloud`**, which is only installed in the
Metis cloud deployment. Ask for a cloud provider without the plugin present → a clear
"install contextvault-cloud" error. This is the "pluggable auth & metadata store from day 1"
design: cloud is a plugin on an open core, not hidden-but-shipped code.

**Why also split the SDK out of today's `contextvault-client`:** it currently bundles SDK +
CLI. The CLI moves into the new `contextvault` package; `contextvault-client` keeps only the
SDK (so the daemon can depend on it without dragging in the CLI, and existing SDK
consumers/agentpattern keep working unchanged).

---

## 2. Phase A — Extract cloud code → OSS core daemon has none of it

**Goal:** the published `contextvault-daemon` package contains **zero** Firebase/Mongo/Vertex
source. `STORAGE_PROVIDER=sqlite AUTH_PROVIDER=local ORG_PROVIDER=local` is the whole OSS
surface; cloud is a separate installable plugin.

### A1. Move cloud-only files → `cloud/` (new `contextvault-cloud` package)
- `proto/src/auth/firebase.ts`, `proto/src/org/firestore.ts`
- `proto/src/storage/mongo/*` (provider, hybrid, safety, blob_backend, gcs_blob_backend)
- `proto/src/routes/chat.ts` (Vertex `@google/genai`)
- The Firestore-backed half of `proto/src/auth/apikey.ts` (`verifyApiKey`,
  `updateApiKeyGrantsByActor`, `touchLastUsed`) → cloud.

### A2. Keep shared logic in core
- `auth/apikey.ts` splits: the **backend-agnostic** `projectGrants` + `isApiKeyToken` stay in
  core (local mode uses them too); the Firestore lookups move to cloud.
- `storage/types.ts` (the interface), `storage/catalog_builder.ts`, `permissions*.ts`,
  `embed/*`, all routes except `chat.ts` stay in core.

### A3. Factory plugin-resolution (the seam)
- `auth/factory.ts`, `org/factory.ts`, `storage/factory.ts` switch on the env name:
  built-ins (`sqlite`/`local`/`null`/`test`) construct in-package; cloud names
  (`mongo`/`firebase`/`firestore`) do `await import("contextvault-cloud")` and call its
  registered factory. Missing plugin → explicit `"STORAGE_PROVIDER=mongo needs the
  contextvault-cloud plugin — npm i contextvault-cloud"` error, not a crash.
- `middleware/auth.ts`: the cloud cv_ path (`verifyApiKey`) is resolved via the cloud plugin
  when present; the **local** cv_ path (`verifyLocalApiKey`) is always in core. `/chat` route
  is mounted only when the cloud plugin provides it.

### A4. Dependency hygiene
- `contextvault-daemon` deps shrink to the OSS core set: `express`, `better-sqlite3`,
  `minimatch`, `js-yaml`, `dotenv`, `mammoth`, `pdf-parse`, `@modelcontextprotocol/sdk`,
  `contextvault-client`. **No** firebase-admin / mongodb / @google/genai / @google-cloud/storage.
- `@cocalc/fuse-native` (FUSE, self-host-only, native) → lazy dynamic-import in `index.ts` +
  `optionalDependencies`, so a missing libfuse never breaks `npm i`.
- `@xenova/transformers` (embeddings, already lazy) → **optionalDependency** with graceful
  `noop` fallback; keyword search always works, semantic search lights up if installed. *(Q2)*
- `contextvault-cloud` carries all the heavy cloud deps (firebase-admin, mongodb, genai, gcs).

### A5. Cloud parity
- `cloud/` is built + published (privately) so the Metis cloud installs `contextvault-daemon`
  + `contextvault-cloud` and behaves exactly as today. Existing cloud smokes move to / run
  from `cloud/`.

**Verify:** in an environment where firebase-admin / mongodb / @google/genai are **not
installed at all**, `daemon-local-smoke.ts` passes and the daemon boots — proving the OSS
core never references them. With `contextvault-cloud` installed, the cloud smokes
(`daemon-mongo-smoke`, etc.) still pass.

---

## 3. Phase B — SDK/CLI split + the `contextvault` package

1. **`contextvault-client` → SDK-only.** Remove the `cv` bin and the `cli/*` build entries
   from its `package.json` + `tsup.config.ts`. Keep the SDK + `./openapi` / `./schemas` /
   `./errors` exports. Existing consumers (agentpattern, the daemon's openapi import) are
   unaffected. Bump minor.
2. **New `contextvault` package** (bin `cv`): the CLI we already built (init, ls, cat, push,
   search, watch, agent register/perms, local profiles, cloud login) moves here. It imports
   the SDK from the `contextvault-client` dependency and resolves the daemon via
   `require.resolve("contextvault-daemon")`. `resolveDaemonBin` is rewritten: `--daemon-bin`
   flag → `CONTEXTVAULT_DAEMON_BIN` env → `require.resolve("contextvault-daemon")` →
   in-repo `proto/dist` (dev). Delete the scoped-name guess and the hardcoded `/root/...` path.
3. Apache-2.0 `LICENSE`, OSS README ("create a vault in 30s; connect your agent").

**Verify:** `npm pack` the `contextvault` tarball, install it into a clean temp project with
no in-repo paths available, and run `cv init → push → ls → agent register → cv whoami` against
the daemon it pulled as a dependency. This is the real "one install works" test.

---

## 4. Phase C — MCP server (`cv mcp`) — "any AI agent"

A `cv mcp` subcommand starts a **stdio** MCP server (the transport Claude Desktop/Code,
Cursor, etc. use). It connects to the local daemon over HTTP with a locally-minted `cv_`
token (reusing `/local-keys`), and exposes the vault as MCP tools:

- `vault_search(query)` · `vault_read(uri)` · `vault_list(path?)` · `vault_neighborhood(uri)`
  · `vault_write(path, content)` (governed by the agent write policy) · `vault_catalog()`.

Built on `@modelcontextprotocol/sdk`. Ship a copy-paste config snippet for Claude Desktop /
`claude mcp add` / Cursor in the README. The existing HTTP + `cv_` token path stays for
non-MCP agents/scripts.

**Open Q4:** stdio only for v1 (recommended), or also an HTTP/SSE MCP endpoint for remote agents.

**Verify:** drive the MCP server with a minimal MCP client script; assert `vault_search` /
`vault_read` round-trip against a freshly `cv init`'d vault, and that `vault_write` obeys the
create+revise-own policy.

---

## 5. Phase D — OSS polish + repo prep

- READMEs, `examples/` (a "give your agent a memory" walkthrough), `CONTRIBUTING.md`, a clean
  `.env.example` with everything optional.
- Extraction plan for the standalone **`github.com/metisos/contextvault`** repo (your "full
  repo after we're done"): which dirs move, how the cloud-only bits stay private, CI for
  `npm publish` of `contextvault` + `contextvault-daemon`.
- Publish order (no cycle, so simple): `contextvault-client` (SDK) → `contextvault-daemon`
  → `contextvault`.

---

## 6. Sequencing & "done"

Run A → B → C → D; each is independently shippable. "Done" = a clean-machine `npm i -g
contextvault` gives a working `cv init` local vault, an agent connects over MCP, and `cv
login` still reaches the cloud — with no firebase/mongo/fuse required to install.

Per your standing preference, once you approve I execute the phases in one session, make
tactical calls inline, run the verifications above, and report. I will NOT run `npm publish`
without a separate explicit go-ahead.

## 7. Decisions (locked on approval 2026-06-23)
- **D1 — No cloud code in OSS.** Firebase/Mongo/Vertex are **extracted** into a separate
  `contextvault-cloud` package (private/closed), loaded as a plugin by the daemon's factories.
  The OSS `contextvault-daemon` ships none of it. *(This supersedes the earlier "optional deps"
  approach.)*
- **D2 — SDK package:** keep `contextvault-client` (drop its `cv` bin). Avoids breaking
  agentpattern + the daemon's openapi import.
- **D3 — Embeddings:** `@xenova/transformers` is an **optionalDependency** with graceful
  keyword-only fallback.
- **D4 — Vertex chat:** the `/chat` route moves to `contextvault-cloud` (it's cloud code by
  D1). OSS agents use MCP, not a built-in chat route.
- **D5 — MCP transport:** **stdio** for v1; HTTP/SSE MCP is a later add.
- **D6 — Scope:** execute **A + B + C** this pass; D (READMEs + the standalone repo
  extraction) is a follow-up.

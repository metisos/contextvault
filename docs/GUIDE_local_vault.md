# Creating a Local Context Vault

A complete, client-facing walkthrough for standing up a **local-only Context Vault** and wiring AI agents to it. No cloud account, no Firebase, no external services — the vault runs as a daemon on `127.0.0.1` with SQLite + content-addressed blob storage, and your data never leaves the machine.

This is the recommended substrate for an agentic system that needs shared, governed context: every document is versioned, permissioned, linked by typed edges, and every read/write is recorded in append-only provenance — so you can always answer *"which agent wrote this, when, and from what?"*

---

## 1. What you're setting up

```
┌─────────────────────────────  your machine  ─────────────────────────────┐
│                                                                          │
│  Claude / Cursor / any MCP client ──── cv mcp (stdio) ──┐                │
│                                                         ▼                │
│  Custom agents (HTTP + cv_ token) ────────────► daemon @ 127.0.0.1:7777  │
│                                                         │                │
│  You (cv CLI: push / ls / cat / watch) ─────────────────┤                │
│                                                         ▼                │
│                                    ~/.contextvault/vault/                │
│                                    ├── ctx.sqlite   (metadata, edges,    │
│                                    │                 provenance, grants) │
│                                    └── blobs/       (content-addressed  │
│                                                      file bodies)        │
└──────────────────────────────────────────────────────────────────────────┘
```

Key properties:

- **Loopback-only.** The daemon binds `127.0.0.1` — nothing is reachable from the network. This bind is what makes the trust model safe; do not reverse-proxy it to the outside.
- **One workspace.** Local mode serves a single workspace (default id `local`). Artifacts live at URIs like `ctx://local/<folder>/<slug>`.
- **Two classes of caller.** The human owner (any request from localhost without an agent token) has full rights. Agents authenticate with `cv_...` tokens and are **default-restricted**: they can read, create, and revise *their own* documents — but cannot edit others' work, delete, or move anything unless you explicitly grant it.
- **Everything is auditable.** Every read and write lands in an append-only provenance log attributed to the actor that performed it.

## 2. Prerequisites

- **Node.js 20+** and npm
- Linux or macOS (Windows: use WSL2)

That's it. No API keys, no accounts.

## 3. Install the CLI

```bash
npm i -g @metisos/contextvault
```

This installs the `cv` binary. (The package is scoped — plain `contextvault` on npm is not this project.) Requires **v0.6.0 or later** — 0.5.0 had a broken fresh-install path; `npm update -g @metisos/contextvault` if you installed earlier.

Verify:

```bash
cv --help
```

## 4. Create the vault

```bash
cv init
```

What this does:

1. Creates the data directory (default `~/.contextvault/vault/`).
2. Records a **local profile** in `~/.contextvault/credentials.json` and makes it active — all subsequent `cv` commands target this vault.
3. Launches the daemon in the background (loopback-only, port 7777) and waits for it to report healthy.

Expected output:

```
✓ Local vault ready  (pid 12345)
  data dir:  /home/you/.contextvault/vault
  daemon:    http://127.0.0.1:7777  (loopback-only)
  workspace: local
```

Useful options:

| Option | Meaning |
|---|---|
| `cv init /path/to/dir` | Put the vault data somewhere specific (e.g. inside the client's project) |
| `--port <n>` | Use a different port (default 7777) |
| `-w, --workspace <id>` | Workspace id (default `local`) — appears in every `ctx://` URI |
| `-n, --name <name>` | Display name (default "Local Vault") |
| `--no-start` | Scaffold + record the profile without launching the daemon |
| `--foreground` | Run attached to the terminal (useful under a process supervisor) |

`cv init` is idempotent — re-running it reuses an already-healthy daemon on the same port.

### Managing the daemon

```bash
cv local status     # running? healthy? pid, port, data dir
cv local logs -n 80 # tail the daemon log (~/.contextvault/local/daemon.log)
cv local stop       # stop the background daemon
cv init             # start it again
```

Health check endpoint (unauthenticated): `curl http://127.0.0.1:7777/health`

## 5. Load context into the vault

```bash
# Single file → ctx://local/notes/architecture.md (the filename, extension included, becomes the slug)
cv push ./architecture.md notes

# With a version summary
cv push ./decisions/adr-001.md decisions -s "initial accepted version"

# A whole directory tree
cv push-folder ./client-docs docs

# Browse and read back
cv ls                       # top-level structure
cv ls docs                  # inside a folder
cv cat ctx://local/docs/adr-001.md
```

### Live-sync a folder

To keep a working directory continuously mirrored into the vault:

```bash
cv watch ./shared-context --to docs --background   # detached watcher
cv watch list                                      # see active watchers
cv watch stop [id]                                 # stop one
```

One-shot variants: `cv watch ./dir --once` (sync then exit), `--dry-run` (log without uploading).


## 6. Connect agents — two paths

### Path A: MCP (Claude Desktop, Claude Code, Cursor, any MCP client)

The CLI ships a stdio MCP server that exposes the active vault:

```bash
cv mcp
```

Tools exposed: `vault_search`, `vault_read`, `vault_list`, `vault_catalog`, `vault_neighborhood`, `vault_write`.

**Claude Code:**

```bash
claude mcp add contextvault -- cv mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "contextvault": { "command": "cv", "args": ["mcp"] }
  }
}
```

Notes:

- `cv mcp` serves whichever profile is **active** (the one `cv init` created). Diagnostics go to stderr; stdout is reserved for the MCP protocol.
- `vault_write` goes through the normal daemon write path, so the permission policy applies based on the token in use.

### Path B: HTTP API with an agent key (custom agents, frameworks, scripts)

For agents that speak HTTP rather than MCP, mint a scoped key:

```bash
cv agent register "Research Bot"
# → prints a cv_... token ONCE (store it; only its SHA-256 hash is kept at rest)

cv agent register "Ops Operator" --type operator   # long-running operator identity
cv agent list                                      # all registered agent keys
```

The agent then calls the daemon directly (no proxy, routes at the root):

Requests are scoped to the workspace the agent's key was minted for — no extra headers needed (since v0.6.0; earlier versions required `X-Org-Id: local` on every request). Sending `X-Org-Id: local` explicitly is still fine and still wins if present. (If you chose a different id with `cv init -w`, use that in every `ctx://` URI.)

```bash
BASE=http://127.0.0.1:7777
TOKEN=cv_xxxxxxxx
H_ORG="X-Org-Id: local"

# Search — mode=keyword (FTS5 BM25, default) | vector | hybrid (RRF fusion of
# both — recommended for agents). See §Semantic search below.
curl -s "$BASE/search?q=architecture&limit=10&mode=hybrid" -H "Authorization: Bearer $TOKEN" -H "$H_ORG"

# Browse the catalog (departments/folders → artifact cards)
curl -s "$BASE/catalog" -H "Authorization: Bearer $TOKEN" -H "$H_ORG"
curl -s "$BASE/catalog/folder/docs" -H "Authorization: Bearer $TOKEN" -H "$H_ORG"

# Read an artifact (note: uri is a QUERY parameter)
curl -s "$BASE/artifacts?uri=ctx://local/docs/adr-001.md" -H "Authorization: Bearer $TOKEN" -H "$H_ORG"
# → { artifact: {...}, version: {...}, content: "...", extracted: ... }  (nested, not flat)

# Create a document
curl -s -X POST "$BASE/artifacts" -H "Authorization: Bearer $TOKEN" -H "$H_ORG" \
  -H "Content-Type: application/json" \
  -d '{"uri":"ctx://local/findings/report-1","name":"Report 1","content":"# Findings\n..."}'

# Graph neighborhood of a document (typed edges in/out)
curl -s "$BASE/artifacts/neighborhood?uri=ctx://local/docs/adr-001.md" -H "Authorization: Bearer $TOKEN" -H "$H_ORG"

# Live change feed (Server-Sent Events) — react to writes by other agents/humans
curl -N "$BASE/subscriptions/stream?pattern=**" -H "Authorization: Bearer $TOKEN" -H "$H_ORG"
```

## 6b. Semantic search

Local vaults ship with a full semantic layer (since daemon 0.3.0): every document is embedded locally with **Nomic v1.5** (768-dim, runs in-process via ONNX — no API calls, data never leaves the machine) and `mode=hybrid` fuses keyword BM25 with vector similarity via Reciprocal Rank Fusion.

- **Zero config.** Embedding is on by default. The first embed triggers a one-time model download (~250 MB to the transformers cache); until it completes, and for any doc not yet embedded, search silently covers it with the keyword lane only.
- **Async by design.** Documents embed in the background after each write — writes never wait on the model. Existing vaults upgrading to 0.3.0 backfill themselves automatically on daemon start.
- **Degrades, never errors.** No model, air-gapped machine, or `EMBED_BACKEND=noop` → `hybrid`/`vector` fall back to keyword, and the response's `mode` field tells you what actually ran.
- **Manual backfill** (optional, for watching progress on big vaults): `npx tsx scripts/backfill-embeddings.ts --data-dir ~/.contextvault/vault` from a daemon checkout.

For agents, `mode=hybrid` is the right default: it finds both exact-term matches and conceptually-related documents the keyword lane misses.

## 7. Govern what each agent may do

Agent keys default to the capability set **`read, create, update_own`**:

| Capability | Meaning |
|---|---|
| `read` | Read artifacts, catalog, search |
| `create` | Add new documents |
| `update_own` | Revise documents **it originally authored** |
| `update_any` | Revise anyone's documents (off by default) |
| `delete` | Soft-delete documents (off by default) |
| `move` | Rename/move documents (off by default) |

Inspect and tune per agent:

```bash
cv agent perms <actor_id>                       # show current capabilities
cv agent perms <actor_id> --allow update_any    # widen
cv agent perms <actor_id> --deny create         # narrow to read-only + revise-own
cv agent perms <actor_id> --scope "ctx://local/findings/**"   # limit to a subtree
cv agent perms <actor_id> --json                # machine-readable
```

Design guidance for agentic systems: give each agent in the pipeline **its own key** (its own `actor_id`). Provenance then attributes every write to the specific agent, `update_own` boundaries fall out naturally, and you can revoke or narrow one agent without touching the others.

## 8. Agent-friendly CLI mode

Every command accepts `--json` and `--quiet` for use *by* agents and scripts:

```bash
cv whoami --json
cv agent perms my-bot --json
CONTEXTVAULT_JSON=1 cv workspaces     # env-var equivalents: CONTEXTVAULT_JSON / CONTEXTVAULT_QUIET
```

## 9. Operations

**Backup** — the vault is a single directory. Stop the daemon and copy it:

```bash
cv local stop
cp -a ~/.contextvault/vault /backups/vault-$(date +%F)
cv init
```

**Relocate / dedicated machine** — copy the data dir, run `cv init /path/to/dir` on the target.

**Reset** — `cv local stop`, delete the data dir, `cv init`. (Deleting the data dir destroys all versions and provenance — there is no undo.)

**Files on disk:**

| Path | Contents |
|---|---|
| `<data dir>/ctx.sqlite` | Artifacts, versions, typed edges, actors, grants, provenance, agent keys (hashed) |
| `<data dir>/blobs/` | Content-addressed bodies (SHA-256, immutable) |
| `~/.contextvault/credentials.json` | CLI profiles (local + any cloud) |
| `~/.contextvault/local/` | Daemon pidfile, meta, `daemon.log` |

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| `cv init` → `daemon_not_found` | You're on v0.5.0 — `npm update -g @metisos/contextvault` (or set `CONTEXTVAULT_DAEMON_BIN` as a stopgap) |
| `cv init` reports `daemon_unhealthy` | `cv local logs` — usually a port conflict; retry with `--port 7778` |
| Port already in use | Something else owns 7777. `cv local status`; pick another port |
| Agent HTTP calls → `org_not_found: ws-demo-acme` | You're on daemon < 0.3.0 (or add `X-Org-Id: local` explicitly) — update |
| `cv cat` / `push --force` / watch re-sync → 404 | v0.5.0 bugs, fixed in 0.6.0 — update |
| Hybrid search responds `"mode":"keyword"` | Embed model not available yet (first-run download in progress, failed install, or `EMBED_BACKEND=noop`) — `cv local logs` shows the reason; search still works via keywords |
| Agent gets `403` on PUT/DELETE | Working as designed — the default policy blocks editing others' docs, delete, and move. Widen with `cv agent perms` if intended |
| Agent token lost | Tokens are shown once and stored hashed (a copy is also saved to `~/.contextvault/agents/<id>.token` at registration). Otherwise register a new key |
| `cv` targets the wrong vault | `cv whoami` shows the active profile; `cv use <id>` switches |

**Updating an existing vault machine** (e.g. one already running Context Vault): `npm update -g @metisos/contextvault && cv local stop && cv init` — the V8 schema migration runs automatically on daemon start, existing documents embed themselves in the background, and hybrid search starts working with no manual steps.

## 11. Security notes

- The loopback bind is the security boundary for the *owner* path — any local process without a `cv_` token is treated as the owner. Run the vault on a machine/user account you control; on a shared host, isolate it under its own OS user.
- Agent tokens are stored as SHA-256 hashes; the plaintext appears exactly once at registration.
- Do not expose port 7777 beyond localhost (no reverse proxy, no `0.0.0.0` bind). Multi-user, networked deployment is what the cloud/self-host stack is for — see `docs/SELFHOST.md`.

---

*Package: `@metisos/contextvault` (CLI, Apache-2.0) · daemon engine: `contextvault-daemon`. For the hosted/multi-tenant product see contextvault.metisos.co.*

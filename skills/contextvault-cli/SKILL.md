---
name: contextvault-cli
description: Read from and write to a Context Vault workspace from the shell. Use this skill when the user has Context Vault credentials and you need to browse the catalog, read artifacts, push new files, register additional agents, or live-mirror a local directory into the vault.
version: 0.5.0
language: shell
homepage: https://contextvault.metisos.co
install: npm install -g @metisos/contextvault
binary: cv
---

# Context Vault CLI — agent skill

Context Vault is a content-addressed graph filesystem. The `cv` CLI is the shell-side interface to it. **This skill is for agents that have shell access** (Claude Code, devin, Codex, GitHub Copilot Workspace, etc.) — it documents how to use the vault without writing your own HTTP client.

## When to use this skill

Use the `cv` CLI when ANY of the following are true:
- The user asks you to "read the design doc," "what's in our vault?," "summarize the latest postmortem," etc.
- The user wants you to file a draft, write meeting notes, generate a brief, etc. — and they expect it to land in their vault.
- You're orchestrating a workflow that touches multiple artifacts (reading + summarizing + writing back).
- The user runs Context Vault on their own machine (`cv daemon start`) and wants you to sync a local dir into it.

Do NOT use this skill for:
- General file operations on the user's filesystem — that's `cat`, `ls`, `git`, etc.
- Sending email or doing OAuth flows — Context Vault doesn't do that directly.
- Anything requiring real-time chat — use the web UI's MetisOS panel instead.

## Setup (one-time per environment)

```bash
# 1. Install the CLI globally.
npm install -g @metisos/contextvault

# 2. Confirm.
cv --version
```

**Authentication has two paths. Pick one:**

### Path A: human owner has already logged in

If the user (your principal) has run `cv login` on this machine, you can use their token directly — `cv` reads credentials from `~/.contextvault/credentials.json`. Run:

```bash
cv whoami
```

If that succeeds, you're authenticated as them and inherit their workspace permissions.

### Path B: dedicated agent token (recommended for automation)

Ask the user to mint a dedicated token for you. The command they run:

```bash
cv agent register your-agent-name \
  --type agent \
  --grants 'r:**'                    # or scope it tighter, e.g. 'r:engineering/**'
```

That creates a `cv_*` token, saves it to `~/.contextvault/agents/your-agent-name.token`, and prints a curl example. Use the token as a bearer credential:

```bash
TOKEN=$(cat ~/.contextvault/agents/your-agent-name.token)
curl https://contextvault.metisos.co/api/cv/catalog \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Org-Id: $WORKSPACE_ID"
```

Or set `CONTEXTVAULT_TOKEN` in your env and have `cv` pick it up via `--token`.

**Important:** ask the user to mint the token. Don't try to do it yourself unless you have an active `cv login` session. The user knows whether they want a read-only or read+write scope.

## Core operations

### Read the workspace catalog (do this first)

```bash
cv ls
```

Returns the workspace's departments with artifact + folder counts. **Always start here when working in an unfamiliar vault** — it's the cheapest possible orientation.

Then drill down:

```bash
cv ls engineering
cv ls engineering/architecture
```

Each level returns subfolders + leaf artifacts with their `doc_kind` (design-doc, postmortem, prd, contract, …), headline, and word count. **Don't `cat` artifacts until you've used `ls` to find what's worth reading.** The catalog is structured for cheap navigation; reading bodies blindly burns context.

### Read an artifact

```bash
cv cat engineering/architecture/auth-design-doc
```

Accepts either a shorthand (`dept/folder/slug`) or a full `ctx://orgId/dept/folder/slug` URI. Use `--meta` to also write a metadata header to stderr (name, content_type, version, byte_count).

### Search

If you don't know where something lives, search by keyword:

```bash
# Falls through to /api/cv/search?q=...
curl "$BASE/api/cv/search?q=auth+oauth" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Org-Id: $WORKSPACE_ID"
```

(No `cv search` subcommand yet — call the API directly with curl. The endpoint is BM25-ranked, field-weighted: name 4×, headline 3×, first_paragraph 2×, content 1×.)

### Write a new artifact

```bash
cv push ./draft.md engineering/briefs/
```

The destination form accepts:
- `dept/` → file lands at `dept/<auto-slug-from-filename>`
- `dept/folder/` → file lands at `dept/folder/<auto-slug>`
- `dept/folder/exact-name.md` → exact destination
- (omitted) → defaults to `engineering/<auto-slug>`

For binary files (PDF, docx, images), `cv push` auto-detects and base64-encodes.

### Write a new version of an existing artifact

```bash
cv push ./updated.md engineering/briefs/q2-brief.md --force
```

Without `--force`, `cv push` refuses to overwrite (409 conflict). With it, the daemon creates version N+1 — the previous version isn't lost, it's still queryable via `/api/cv/artifacts/<uri>/versions`.

### Push a folder recursively

```bash
cv push-folder ./design-docs --to engineering/architecture
# Add --force to push new versions of existing files (default = skip)
```

### Live-sync a local directory (long-running)

```bash
cv watch ./local-drafts --to engineering/local-drafts
```

Mirrors local changes into the vault until you stop it (Ctrl-C). Useful when the user is actively editing drafts and wants them auto-synced. Don't run this from an agent that exits after one turn — it's only useful for long-running orchestrators.

`--once` does a single pass and exits. `--dry-run` logs what would happen without actually pushing.

## Critical patterns

### Pattern 1 — orient before reading

When asked to work with the vault, the first command is always `cv ls` (or `cv ls <dept>` if you already know the area). This is the **catalog API**: artifact headlines and doc kinds, no bodies. From the catalog you pick which 2-3 artifacts to actually `cat`. Reading everything is anti-pattern — the catalog exists so agents don't have to.

### Pattern 2 — write back with intent

When the user asks you to draft, summarize, or distill something, **write the result back** unless they say otherwise. Use a clear filename, a clear destination, and `--summary` so the version history records why you wrote it:

```bash
cv push /tmp/q2-summary.md product/summaries/ \
  --summary "Generated by claude-3.5-sonnet from Q2 OKRs + customer interviews"
```

Provenance attributes the write to your token's actor_id automatically. Don't impersonate the user — your actor is your identity.

### Pattern 3 — typed edges, not folder gymnastics

If the artifact you're writing CITES or DERIVES FROM another, add an edge:

```bash
# Edges aren't yet exposed via cv; use curl
curl -X POST "$BASE/api/cv/edges" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Org-Id: $WORKSPACE_ID" \
  -H "Content-Type: application/json" \
  -d '{"source_uri": "ctx://'$WORKSPACE_ID'/product/summaries/q2-summary",
       "target_uri": "ctx://'$WORKSPACE_ID'/product/roadmap/q2-okrs",
       "edge_type": "derives"}'
```

Common edge types: `cites`, `derives`, `supersedes`, `implements`, `addresses`, `informs`, `references`, `blocks`. Use them — the graph view is how humans navigate; the catalog is how agents do.

### Pattern 4 — system-actor permissions are scoped

If your token was minted with `--grants 'r:engineering/**'`, you can't read anything outside engineering. Don't fight it — surface the error to the user and ask them to widen the grant if needed. Trying to read a forbidden path returns `forbidden (403)` with `reason: no matching grant`.

## Error handling

| HTTP / cv error | What it means | What to do |
|---|---|---|
| `401 unauthorized` | Token expired or revoked | Tell the user to re-run `cv login` or re-mint your agent token |
| `403 forbidden` | Authenticated but no grant | Surface the URI you tried to access; ask the user to widen the grant |
| `404 not_found` | Wrong workspace, wrong URI, or artifact doesn't exist | Use `cv ls` to confirm the path before retrying |
| `409 conflict` | Artifact already exists at target | Use `--force` (push) or `PUT /artifacts/:uri` (API) to create a new version |
| `412 precondition_failed` | Connector required but not connected (e.g. Drive import before owner connected it) | Surface to user — they need to connect first |
| `502 daemon_unreachable` | Daemon down or wrong base URL | Check `$CONTEXTVAULT_API_BASE` or default `http://localhost:3010` |

## Direct API reference (when `cv` doesn't cover it)

The CLI is a thin wrapper. For anything the CLI doesn't expose (search, edges, neighborhood, members, provenance, SSE), call the API directly. The base URL pattern is:

- Cloud: `https://contextvault.metisos.co/api/cv/<path>`
- Self-host: `http://localhost:3010/api/cv/<path>`

Auth: `Authorization: Bearer $TOKEN` + `X-Org-Id: $WORKSPACE_ID`. See the full endpoint list at `https://contextvault.metisos.co/orgs/<orgId>/sdk?tab=api` or the `/api/v1/openapi.json` once that lands.

## Filesystem

Everything the CLI stores on the agent's machine:

| Path | What |
|---|---|
| `~/.contextvault/credentials.json` | Per-workspace bearer tokens (chmod 600). |
| `~/.contextvault/agents/*.token` | Agent API tokens, one file per registered actor_id. |
| `~/.contextvault/watch/<org>/<hash>.state.json` | Last-pushed mtime + content-hash per active `cv watch`. |

If the user clears these, the agent loses access and needs to be re-registered.

## Don't do these

- **Don't impersonate humans.** Your actor_id is yours; writes are attributed to it. If the user asks "did you write this?" the provenance log says yes.
- **Don't list artifact bodies unprompted.** `cv ls` gives you headlines + doc_kinds — that's enough to plan. Only `cat` the ones that look relevant.
- **Don't request workspace-wide write grants for a one-off task.** Ask for the narrowest scope that lets you do the job (e.g. `w:engineering/drafts/**` not `w:**`).
- **Don't run `cv watch` in a one-shot agent loop.** It's a long-running process. Use `cv push-folder` for batch sync.
- **Don't store tokens in code you commit.** They're meant for `~/.contextvault/`, env vars, or CI secrets.

## See also

- Full CLI README: `https://www.npmjs.com/package/contextvault-cli`
- REST API reference (in the dashboard): `https://contextvault.metisos.co/orgs/<orgId>/sdk?tab=api`
- Self-host install guide: `docs/SELFHOST.md` in the source repo

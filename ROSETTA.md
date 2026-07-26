# Rosetta

> Context Vault — graph-filesystem substrate for the agent-native organization. Two-track repo: a completed Python autoresearch experiment that produced the file format, and a working TypeScript daemon prototype (FUSE + HTTP+SSE) that implements the production design.

<!-- rosetta:sections:
overview
tech stack
architecture
directory structure
conventions
entry points
key patterns
module index
gotchas
agent notes
-->

## Overview

Context Vault is the storage layer of the MetisOS stack — every artifact (code, docs, contracts, tickets, decisions) lives as a content-addressed node with typed edges, full version history, append-only provenance, and permission enforcement by construction. Humans see a normal filesystem (FUSE mount); agents see a typed graph over the same blobs.

This repo contains two halves of one project:

1. **Phase 1 autoresearch** (Python, complete) — a Karpathy-style ratchet loop on `filesystem.py` that produced the validated file format. 27 experiments, baseline 0.28 → final composite score **0.8324**. Writeup in `docs/RCOM_FORMAT.md`.
2. **Production prototype** (TypeScript, working) — `proto/` is a single-process daemon (~2,400 lines) that speaks FUSE (POSIX) and HTTP+SSE (ContextSync v0.3 + draft typed-edges extension) over one unified store. Demoes cross-machine sync (~200ms peer-side appearance) and two policy-bounded Operators against Groq.

The product framing (deck-ready) is in `docs/MetisOS_OnePager.md` and `docs/Context_Vault_Product_Plan.md`. The strategic philosophy is in `docs/philosphy.md`.

## Tech Stack

- **Languages:** Python 3 (autoresearch), TypeScript / Node.js (daemon + web + CLI)
- **Storage:** **dual backend behind a `StorageProvider` interface** (see `proto/src/storage/`). `STORAGE_PROVIDER=sqlite` (default, self-host) uses content-addressed blobs (SHA-256, sharded by first 2 hex) + SQLite WAL (`ctx.sqlite`) — schema V6: artifacts, versions, edges, actors, grants, provenance, folder_metadata, idempotency_keys, agent_invocations, plus FTS5 (`artifacts_fts`) over name/headline/first_paragraph/content. `STORAGE_PROVIDER=mongo` (cloud / multi-tenant) uses MongoDB (per-workspace `workspace_id` partition on every doc) + a pluggable `BlobBackend` (filesystem today, GCS later) + 768-dim embeddings stored as `number[]` arrays. Mongo path has `$text` BM25 + in-process cosine + RRF hybrid. Since schema V8 (daemon 0.3.0, 2026-07-26) the SQLite path has the same semantic layer: `versions.embedding` (Float32 BLOB, 768-dim) + `semantic_text`, async post-commit embedding via `storage/sqlite/semantic.ts` (EmbedQueue, auto-backfill on boot), and keyword/vector/hybrid modes with shared RRF fusion (`storage/rrf.ts`).
- **Transport:** FUSE (`mount.ts` via `@cocalc/fuse-native`), Express HTTP, Server-Sent Events for change subscriptions
- **Sync:** peer-to-peer over HTTP+SSE (`peer.ts` + `sync.ts`), no central server
- **Web UI:** Next.js 16.2.6 (Turbopack) + React 19, ~1100 lines of `cv-*` CSS in `globals.css`. Browser → Next routes → daemon at `localhost:7777` via the `/api/cv/*` proxy.
- **Tenancy / auth:** Firebase Auth (Email/Password + Google) + Firestore (`metisos-prod`). Workspaces, members (subcollection), invites, apiKeys, connectors, cliDevices, chat_messages all live in Firestore. Daemon checks membership via a 60s LRU cache.
- **Headless-agent auth:** opaque `cv_<base64>` tokens (SHA-256 hashed at rest), Firestore-backed `apiKeys` subcollection. Daemon auth middleware forks on the `cv_` prefix → API-key path; everything else → Firebase ID-token path.
- **AI integration:** Google Vertex AI Gemini for MetisOS chat, aligned with the main MetisOS platform. Defaults: `USE_VERTEX_AI=true`, project `metisos-prod`, location `global`, model `gemini-3.1-pro-preview`. **Embeddings:** Nomic v1.5 local via `@xenova/transformers` (768-dim L2-normalized, asymmetric `search_document:` / `search_query:` prefixes). `EMBED_BACKEND=nomic` (default) | `noop` (tests).
- **Email:** Resend (verified `metisos.co` domain, sharing Atlas's key for now) for member-invite transactional email.
- **External integrations:** Arcade.dev for managed OAuth (Google Drive bulk import; Notion/Slack queued). Tools used: `GoogleDrive.SearchFiles`, `GoogleDrive.DownloadFile`, `GoogleDrive.GenerateGoogleFilePickerUrl`.
- **CLI:** the live CLI is **`client/`** (package `contextvault-client` **v0.4.0**, bin `cv`) — commander.js + `@inquirer/prompts` for the interactive menu + a typed SDK (`client/src/sdk/`). NOTE: the older `cli/` dir (`contextvault-cli` v0.1.0) that earlier ROSETTA sections reference is retired — ignore it. The CLI is **local-or-cloud and human-or-agent friendly**: cloud profiles auth via browser device-flow and route through the Next proxy `/api/cv/*`; **local profiles** (`cv init`) talk directly to a loopback daemon (no proxy, no login). Global `--json`/`--quiet` (+ `CONTEXTVAULT_JSON`/`_QUIET` env) for agent use. `cv watch` is a first-class sync listener (`watch start|list|stop`, `--background`). Profiles live in `~/.contextvault/credentials.json` (`kind: cloud|local`); the background local daemon is managed via `cv local status|stop|logs`.
- **Self-host:** multi-stage Dockerfile (daemon + Next standalone + tini) and `docker-compose.yml`, or bare-metal via `cv daemon start`. Self-host uses the SQLite backend by default.
- **Cloud / multi-tenant deployment:** MongoDB Atlas (currently sharing the Meridian cluster `cluster0.ba8ihxq.mongodb.net`, separate database `contextvault_db`). Daemon stays on this machine for v1 — state is in Atlas, daemon is stateless, future move to a dedicated VM is a 10-minute job. Operational reference: `docs/RUNBOOK_cloud_ops.md`.
- **Python deps:** stdlib + PyYAML only (autoresearch constraint — single-file, no DB)
- **Related external repos:** `github.com/metisos/contextsync-protocol` (the open spec), `/root/agentpattern/` (MetisOS Operators — source of the Arcade integration + Firebase project + Resend email patterns we ported)

## Architecture

```
   ┌────────────────────────────────────────────────────────┐
   │  Two artifacts in this repo                            │
   └────────────────────────────────────────────────────────┘

   PHASE 1 — autoresearch (complete)
   ┌─────────────┐   ┌──────────────┐   ┌───────────────┐
   │ filesystem  │──▶│  harness.py  │──▶│ results/      │
   │ .py (edit)  │   │ (FIXED)      │   │ log.jsonl     │
   └─────────────┘   │ eval_tasks.py│   └───────────────┘
                     │ (FIXED)      │
                     └──────────────┘
   composite metric: 0.40*task + 0.25*tokens + 0.20*fidelity + 0.15*retrieval

   PRODUCTION PROTOTYPE — proto/
   ┌──────────────┐   ┌──────────────────────────────────┐
   │  VS Code,    │──▶│  fuse/mount.ts                   │
   │  any editor  │   │  (POSIX syscalls)                │
   └──────────────┘   └────────────┬─────────────────────┘
                                   │
                      ┌────────────▼─────────────────────┐
                      │  flushqueue.ts (150ms debounce)  │
                      └────────────┬─────────────────────┘
                                   │
        ┌──────────────────────────┴──────────────────────────┐
        ▼                                                     ▼
   ┌──────────────┐   ┌────────────┐   ┌─────────┐   ┌────────────────┐
   │ blobstore.ts │   │   db.ts    │   │ events  │   │ routes/        │
   │ (SHA-256     │   │ (ctx.sql:  │   │ .ts     │   │ subscriptions  │
   │  blobs)      │   │  artifacts │   │ (in-    │   │ (SSE out)      │
   └──────────────┘   │  versions  │   │  proc   │   └───────┬────────┘
                      │  edges     │   │  bus)   │           │
                      │  actors    │   └─────────┘           ▼
                      │  grants    │                  ┌────────────┐
                      │  provenance│                  │  peer/     │
                      │  )         │                  │  sync      │
                      └────────────┘                  │  (peer →   │
                                                      │   peer)    │
                                                      └────────────┘
```

Data flow: a write (FUSE syscall, HTTP POST, or chat-agent tool call) hits the flushqueue, which atomically writes a blob, version row, provenance row, and any new edges. An event fires; the SSE route fans it out to subscribers (browser UI, Operators, peer daemons). Peer daemons direct-write to their own store, preserving `author_id` across the hop.

## Directory Structure

```
filesystem.py      # PHASE 1 editable asset — the asset the ratchet loop optimized
harness.py         # PHASE 1 fixed harness — corpus generation, metric, runner
eval_tasks.py      # PHASE 1 fixed eval suite (25 tasks)
program.md         # PHASE 1 brief: what the agent could/couldn't change
results/log.jsonl  # PHASE 1 experiment log (every attempt, kept or discarded)
corpus/            # PHASE 1 generated test corpus

prd.md             # ORIGINAL PRD — pre-pivot tier-A/B plan (superseded)
newprd.md          # CURRENT PRD — graph-filesystem production design (5 phases, 10 weeks)

proto/             # TypeScript daemon (contextvault-daemon)
├── src/
│   ├── index.ts          # daemon entrypoint (shebang'd for bin install); calls makeStorageProvider() once
│   ├── server.ts         # Express setup; attaches StorageProvider via req.storage middleware
│   ├── db.ts             # SQLite schema V6 + auto-migrations (V2→V3→V4→V5→V6) — used by SqliteStorageProvider
│   ├── blobstore.ts      # content-addressed filesystem storage — used by SqliteStorageProvider
│   ├── flushqueue.ts     # write coalescing, atomic version+blob+provenance
│   ├── format.ts         # YAML front-matter + markdown body
│   ├── permissions.ts    # default-deny grant evaluation — used by SqliteStorageProvider
│   ├── extract_metadata.ts  # heuristic: headline / first_paragraph / doc_kind (shared)
│   ├── catalog.ts        # SQLite-bound hierarchical catalog (sqlite path) + CatalogCache (shared)
│   ├── extract.ts        # mammoth (docx) + pdf-parse text extraction
│   ├── events.ts         # in-process event bus
│   ├── peer.ts           # peer registry (SQLite-mode only — uses raw db/blobs)
│   ├── sync.ts           # peer-to-peer SSE consumer (SQLite-mode only)
│   ├── ui.ts             # legacy single-page UI (retirement pending)
│   ├── storage/          # ★ StorageProvider abstraction — every route reads via req.storage
│   │   ├── types.ts          # interface; SearchMode = keyword|vector|hybrid; ArtifactCardData; multi-tenant invariants documented
│   │   ├── factory.ts        # picks impl from STORAGE_PROVIDER env; returns legacyDb/legacyBlobs for SQLite features
│   │   ├── catalog_builder.ts # backend-agnostic aggregator used by Mongo provider
│   │   ├── sqlite/provider.ts # wraps db.ts/blobstore.ts/permissions.ts/catalog.ts behind the interface
│   │   └── mongo/
│   │       ├── provider.ts     # Mongo + workspace_id partition + multi-doc tx
│   │       ├── safety.ts       # ensureWorkspace, ensureWorkspaceAll — result-boundary assertion
│   │       ├── blob_backend.ts # BlobBackend interface + FilesystemBlobBackend (GCS later)
│   │       └── hybrid.ts       # RRF (k=60) fusion of $text BM25 + in-process cosine
│   ├── embed/            # ★ embedding pipeline
│   │   ├── types.ts          # EmbedProvider interface + cosine() + l2Normalize()
│   │   ├── nomic.ts          # Nomic v1.5 via @xenova/transformers, asymmetric prompts
│   │   └── factory.ts        # EMBED_BACKEND switch (nomic | noop)
│   ├── auth/
│   │   ├── types.ts      # AuthProvider interface + AuthIdentity { kind: human|api_key }
│   │   ├── firebase.ts   # Firebase ID-token verifier
│   │   ├── apikey.ts     # cv_ token verifier + projectGrants (storage-provider-backed; legacy SQLite variant kept)
│   │   ├── null.ts       # always-denies stub
│   │   └── test_provider.ts  # ★ AUTH_PROVIDER=test → accepts Bearer test:<uid>[:<orgId>]; NEVER in production
│   ├── org/
│   │   ├── firestore.ts  # workspaces + members subcollection lookup, 60s LRU cache
│   │   ├── null.ts
│   │   └── test_provider.ts  # ★ ORG_PROVIDER=test → every caller owns every org; for HTTP smoke
│   ├── middleware/
│   │   ├── auth.ts       # forks on `cv_` prefix → apikey vs firebase; actor bootstrap moved to org middleware
│   │   ├── org.ts        # member role lookup + workspace-scoped actor + grant upsert via req.storage
│   │   └── storage.ts    # ★ attaches req.storage + req.storageKind to every request
│   ├── fuse/             # FUSE mount — SQLite-mode only (kernel mount = local fs co-process)
│   └── routes/           # ALL routes use req.storage exclusively as of 2026-05-18 refactor
│       ├── artifacts.ts  # POST/GET/PUT/DELETE/move/neighborhood
│       ├── edges.ts      # typed-edge CRUD + GET /edges/all
│       ├── catalog.ts    # GET /, /stats, /dept/:dept, /folder/:path
│       ├── search.ts     # FTS5 BM25 search
│       ├── folders.ts    # folder_metadata CRUD (owner-edited descriptions)
│       ├── chat.ts       # /chat — MetisOS via Vertex Gemini + catalog navigation tools
│       ├── workers.ts    # /workers /operators /agents — org-scoped
│       ├── subscriptions.ts  # SSE feed
│       └── provenance.ts, actors.ts, permissions.ts
├── scripts/
│   ├── migrate-workspaces-to-members.ts  # PR-C.1 backfill (one-shot)
│   ├── seed-demo-org.ts                  # Firestore demo workspace doc
│   ├── seed-demo-content.ts              # 100-artifact Helios Robotics seeder
│   ├── seeds/demo-manifest.ts            # the manifest (slugs, depts, edges, kinds)
│   ├── seeds/cache/                      # LLM-generated bodies (gitignored)
│   ├── backfill-metadata.ts              # V4 metadata for pre-V4 artifacts
│   ├── migrate-acme-to-demo-org.ts
│   ├── migrate-rename-chat-agent.ts
│   ├── cloud-smoke.ts                    # ★ Phase 0 Atlas connectivity check
│   ├── mongo-e2e-smoke.ts                # ★ StorageProvider end-to-end (18/18)
│   ├── daemon-mongo-smoke.ts             # ★ HTTP-level smoke vs Mongo (17/17)
│   ├── daemon-sqlite-smoke.ts            # ★ HTTP-level smoke vs SQLite (9/9)
│   ├── migrate-sqlite-to-mongo.ts        # ★ workspace-scoped or all; --dry-run, --verify
│   └── backfill-embeddings.ts            # ★ embed every version where embedding is null
└── web/              # Next.js dashboard (contextvault-web)
    ├── app/
    │   ├── (auth)/sign-in,sign-up/       # Suspense-wrapped — returnTo handling
    │   ├── (app)/orgs/                   # lobby + workspace shell
    │   │   ├── page.tsx                  # /orgs lobby (greeting + cards + demo CTA)
    │   │   └── [orgId]/(views)/{workspace,uploads,import,members,provenance,sdk,admin}/
    │   ├── accept-invite/page.tsx        # invite landing — checks email match
    │   ├── device/page.tsx               # CLI device-flow approval page
    │   └── api/
    │       ├── cv/[...path]/             # daemon proxy
    │       ├── cv/sse/                   # SSE proxy (token via querystring)
    │       ├── orgs/[orgId]/             # members, invites, api-keys, connectors, import
    │       ├── cli/                      # device-code, token, approve (CLI auth)
    │       └── invites/[token]/, /accept # invite preview + accept
    ├── components/dashboard/
    │   ├── admin/{Members,Permissions,ApiKeys,Grants,Folders,Workspace}Tab.tsx
    │   ├── views/{Workspace,Files,Graph,Import}View.tsx
    │   ├── ChatPanel.tsx + ChatMessage.tsx + ChatToggle.tsx
    │   └── OrgSwitcher.tsx, Sidebar.tsx, Header.tsx, DocumentViewer.tsx, ...
    ├── contexts/{Auth,Dashboard,Chat}Context.tsx
    ├── lib/
    │   ├── api.ts            # browser API client (call/fetchSelf helpers)
    │   ├── arcade.ts         # Arcade.dev wrapper + per-org connector Firestore CRUD
    │   ├── api-keys.ts       # cv_ token generation + hashing
    │   ├── members.ts, invites.ts, email.ts, cli-devices.ts, import-runner.ts
    │   └── firebase.ts, firebase-admin.ts
    └── next.config.ts        # output: 'standalone' for self-host bundling

cli/                          # contextvault-cli
├── src/
│   ├── index.ts              # commander.js entry — `cv` with no args → menu
│   ├── lib/{banner,config,client}.ts
│   └── commands/{login,whoami,workspaces,logout,ls,cat,push,push-folder,watch,agent,daemon,menu}.ts
├── tsup.config.ts            # ESM bundle build, single dist/index.js
└── README.md

docker/                       # self-host
├── entrypoint.sh             # tini-driven launcher for daemon + Next standalone
Dockerfile                    # multi-stage: daemon build, Next build, slim runtime
docker-compose.yml            # `cv-data` volume; reads .env
.env.example                  # documented required + optional env vars

docs/              # Strategic + technical docs (see docs module)
├── PLAN_dashboard_integration.md       # Phase 4-6 plan — shipped
├── PLAN_phase5_metisos_chat.md         # Anthropic Haiku migration — shipped
├── PLAN_vertex_gemini_chat.md          # Vertex Gemini migration — shipped 2026-05-27
├── PLAN_chat_markdown_rendering.md     # MetisOS chat Markdown/citation rendering fix
├── PLAN_agent_protocol.md              # hierarchical catalog substrate — shipped
├── AGENT_PROTOCOL.md                   # external-facing protocol spec
├── PLAN_lobby_arcade_bulk.md           # PR-A + PR-B — shipped
├── PLAN_team_members_cli_selfhost.md   # PR-C/D/E/F — shipped
├── SELFHOST.md                         # self-host install guide
├── RELEASE.md                          # v0.1.0 release checklist + outstanding items
└── RCOM_*.md, MetisOS_*.md, FAQ_*.md   # earlier strategic docs
drafts/            # Work-in-progress: spec-edges proposal, visual prompts
```

## Conventions

- **Every storage call goes through `req.storage`.** No route or middleware should import `better-sqlite3` or `mongodb` directly — that breaks the backend abstraction. The only files allowed to know what backend is in use are `proto/src/storage/factory.ts`, the impls under `proto/src/storage/sqlite/` and `proto/src/storage/mongo/`, and `proto/src/index.ts` (which routes the legacy `db`/`blobs` handles to SQLite-only features: FUSE + peer sync).
- **Every storage method takes `workspaceId` as the first argument.** No exceptions. This is the structural multi-tenant safeguard — the compiler refuses to let you write a cross-tenant query. The Mongo path also asserts `workspace_id` at every result-document boundary via `ensureWorkspace` / `ensureWorkspaceAll` (`proto/src/storage/mongo/safety.ts`).
- **The editable/fixed boundary is sacred.** In `filesystem.py` / `harness.py` / `eval_tasks.py` / metric formula: only `filesystem.py` is editable. The harness and eval suite are off-limits. This is the autoresearch contract.
- **`ctx://` URIs are content-addressed and stable.** `ctx://{org}/{domain}/{id}`. The URI persists across renames and moves; resolution goes URI → version → SHA-256 → blob.
- **Default-deny permissions.** Every read/write checks `can(actor, op, uri)`. The chat agent (`metis-chat-agent`) has its own actor identity with `agent_class: assistant`; its writes carry `author_id=metis-chat-agent`, never impersonate the user.
- **Provenance is append-only.** Every read and every write is a row. Never mutate or delete provenance.
- **Typed edges, not folders.** Organizational structure lives in edge types (`cites`, `derives`, `supersedes`, `contains`, `implements`, `informed-by`, `flagged-for-review`) — folders are presentation only. Don't conflate them.
- **YAML format is validated, don't redesign it.** The Phase 1 format (flow-style YAML front-matter + markdown body, compact `perms:{r,w}`, positional tuples for versions/access_log, default-valued field elision, H1+keywords stripped from body and reconstructed on read) is the empirical winner across 27 experiments. Port it forward; don't replace it without evidence.

## Entry Points

| File | Purpose |
|------|---------|
| `harness.py` | Run a phase-1 experiment: `python harness.py run` → emits `SCORE=...` |
| `program.md` | Phase-1 ratchet-loop brief: what's editable, the metric, the API contract |
| `proto/src/index.ts` | Daemon entrypoint (`contextvault-daemon` bin) |
| `proto/web/` | Next.js dashboard — run with `npm run dev` (port 3010 in this repo) |
| `proto/scripts/seed-demo-content.ts` | Seed the 100-artifact Helios Robotics demo workspace |
| `proto/scripts/migrate-workspaces-to-members.ts` | One-shot: backfill `members` subdocs for legacy single-owner workspaces |
| `proto/src/routes/chat.ts` | MetisOS — Vertex Gemini chat with catalog navigation tools |
| `cli/src/index.ts` | CLI entrypoint (`contextvault-cli` → `cv` binary). No args → interactive menu. |
| `Dockerfile` + `docker-compose.yml` | Self-host bring-up. `docker compose up -d` boots the full stack. |
| `docs/RELEASE.md` | v0.1.0 release checklist — npm publish, Docker push, Drive test |
| `docs/SELFHOST.md` | End-to-end self-host install guide (Docker + bare-metal paths) |
| `docs/PLAN_team_members_cli_selfhost.md` | The plan that drove PRs C/D/E/F (all shipped) |
| `docs/PLAN_graph_canvas.md` | Pan/zoom infinite canvas + click-to-inspect in GraphView — shipped 2026-05-13 |
| `docs/PLAN_storage_provider_and_semantic_layer.md` | StorageProvider abstraction + Mongo cloud backend + Nomic embeddings + RRF hybrid retrieval — shipped 2026-05-18 |
| `docs/STATUS_storage_provider_and_semantic_layer.md` | What shipped (3 smoke suites green: 18/18 storage + 17/17 mongo HTTP + 9/9 sqlite HTTP regression) and what's deferred |
| `docs/RUNBOOK_cloud_ops.md` | Day-2 ops for the Mongo cloud path: env, health, backup, per-tenant delete, AVS quota workaround, migration cutover |
| `proto/scripts/mongo-e2e-smoke.ts` | Authoritative "is the Mongo path healthy" test — exercises every StorageProvider method against live Atlas |
| `proto/scripts/daemon-mongo-smoke.ts` | Boots daemon in-process with STORAGE_PROVIDER=mongo + AUTH_PROVIDER=test + ORG_PROVIDER=test; hits 17 HTTP endpoints |
| `docs/CV_OPERATOR_CONNECTION.md` | End-to-end flow of how a Digital Operator in MetisOS connects to CV workspaces — trust model, per-operator identity (`actor_id = operatorId`), member auto-registration, provenance attribution |
| `docs/PLAN_agent_protocol.md` | Hierarchical catalog substrate — shipped, defines /catalog, /search, /artifacts/neighborhood |
| `newprd.md` | Original production PRD (graph-filesystem design, 5 phases) |
| `docs/RCOM_ARCHITECTURE.md` | Architecture diagrams + commentary on the daemon |
| `docs/MetisOS_OnePager.md` | Elevator pitch for the four-layer stack |

## Key Patterns

**Atomic write fan-out (flushqueue).** A debounced write applies `(blob, version, edges, provenance, event)` in one transaction so subscribers never see a partial state. See `proto/src/flushqueue.ts` and the §8 walkthrough in `docs/RCOM_ARCHITECTURE.md`.

**Operator pattern.** An Operator is a process that subscribes to an SSE pattern, evaluates a policy on each event (often via an LLM), and writes back to the Vault as a first-class actor. The compliance Operator follows this exactly: subscribe → Groq classify → write `compliance/flag-*` artifact with `flagged-for-review` edge to the source.

**Graph-grounded chat.** `routes/chat.ts` rebuilds a system prompt every turn from the readable subset of the vault (filtered through `can(...)`), then exposes `create_artifact` and `add_edge` as OpenAI-compatible tool calls Groq can invoke. Loop runs up to 5 iterations. The agent's writes are normal vault writes — same provenance, same SSE events, same permissions.

**The seven philosophy verbs.** Ingest, Index, Link, Version, Permission, Reason, Act — every demo flow exercises all seven. They are the correctness contract for the substrate. See `docs/philosphy.md`.

**Hybrid retrieval (RRF).** `proto/src/storage/mongo/hybrid.ts` fuses two ranking lanes via Reciprocal Rank Fusion (k=60): Mongo `$text` BM25 (workspace_id-scoped via compound `find()` + `{ $meta: "textScore" }` sort) AND in-process cosine over `embedding: number[]` arrays loaded from Mongo (workspace_id pre-filter, dedupe to latest version per URI, cosine in Node). Permission filter applied AFTER fusion. We don't use Atlas Vector Search (tier quota; see Gotchas). For workspaces under ~100k artifacts the linear cosine scan is sub-100ms; swap-in for `hnswlib-node` or Qdrant is a one-function change behind `runVector()`.

**Backend-agnostic catalog.** `proto/src/storage/catalog_builder.ts` takes raw `ArtifactCardData[] + Edge[] + Map<folder_path, FolderMetaSlim>` and emits the WorkspaceCatalog / DepartmentCatalog / FolderCatalog shapes. SqliteStorageProvider delegates to the original `proto/src/catalog.ts` (which does its own SQL). MongoStorageProvider fetches via `listArtifactCards` ($lookup) + `listAllEdges` + `listFolderMetadata` and feeds the builder. Routes call `req.storage.getWorkspaceCatalog` — neither knows nor cares which backend served the data.

## Module Index

| Module | Path | Description | Load When |
|--------|------|-------------|-----------|
| autoresearch | `.rosetta/modules/autoresearch.md` | Phase 1 ratchet loop — completed Python experiment that produced the file format | Touching `filesystem.py`, `harness.py`, `eval_tasks.py`, `results/`, or planning a new ratchet cycle |
| proto-daemon | `.rosetta/modules/proto-daemon.md` | The TS daemon: storage, FUSE mount, server, sync, UI | Working anywhere in `proto/src/` |
| proto-operators | `.rosetta/modules/proto-operators.md` | The two Operators (compliance scan, Metis chat) and Groq integration | Touching `examples/compliance-operator.ts`, `proto/src/routes/chat.ts`, or designing a new Operator |
| storage-provider | `.rosetta/modules/storage-provider.md` | The StorageProvider abstraction, Mongo cloud backend, semantic layer, multi-tenant rules | Anything that touches `proto/src/storage/`, `proto/src/embed/`, route refactoring, or "how do I add a new method that needs to work in both backends" |
| format | `.rosetta/modules/format.md` | RCOM file format spec — the YAML+markdown shape Phase 1 produced | Reading or writing artifact files, designing a parser, or proposing a format change |
| docs-map | `.rosetta/modules/docs-map.md` | Index of strategic and technical docs (PRDs, philosophy, deck artifacts) | Need to find the right doc, or asked about strategy / branding / fundraising context |

### Module Loading Policy

- Always load this root `ROSETTA.md` first.
- Modules are additive: include modules relevant to the current task without removing root context.
- If definitions conflict, the module file takes precedence for its scoped area while root conventions remain the baseline elsewhere.
- Humans may curate modules, but agents should never drop modules from context unless the task is unrelated.

## Gotchas

- **The repo is now FOUR packages (open core + cloud plugin) — orient on this first.** (1) `proto/` = **`contextvault-daemon`** — the OSS, local-first engine; SQLite + local/null/test providers only, **zero Firebase/Mongo/Vertex code**. It's also a library (it `exports` its modules as `contextvault-daemon/<path>`). (2) `cloud/` = **`contextvault-cloud`** (private) — the cloud plugin holding Firebase/Firestore/Mongo/Vertex (the files that used to live in `proto/src/{auth/firebase,org/firestore,storage/mongo,routes/chat}`). The Metis cloud = daemon + this plugin. (3) `cli/` = **`contextvault`** (bin `cv`) — the OSS CLI (moved out of `client/`), local + optional cloud login + `cv mcp`. (4) `client/` = **`contextvault-client`** — now **SDK-only** (no `cv` bin). The daemon reaches cloud providers via `loadCloudPlugin()` (`proto/src/cloud_plugin.ts`), a dynamic `import("contextvault-cloud")` resolved only when `STORAGE_PROVIDER=mongo` / `AUTH_PROVIDER=firebase` / `ORG_PROVIDER=firestore`. Provider factories are now **async**. Plan: `docs/PLAN_contextvault_oss_local_vault.md`; full notes 2026-06-24. **NB: much of the directory/structure/CLI prose below still describes the pre-split layout — trust this gotcha + the 2026-06-24 notes where they conflict.**
- **Write permissions are granular, not a single `write`.** `Operation` includes `create | update_own | update_any | delete | move` alongside legacy `read | write | admin`. The matching rule lives in ONE pure module — `proto/src/permissions_policy.ts` (`grantSatisfies`) — imported by BOTH the SQLite `can()` and Mongo `can()`; never re-implement it per backend. A `write`/`admin` grant is a SUPERSET of the whole write-family (so humans' `read,write` auto-grant is unchanged). **Agents default to `read,create,update_own`** — they can create + revise their OWN docs (v1 author via `getArtifactCreator`) but cannot edit others', delete, or move. `routes/artifacts.ts` enforces at POST/PUT/DELETE/move; `projectGrants` downgrades a legacy agent `write` → `create,update_own`. Edit per-agent caps via `/agent-permissions/:actorId` (PATCH, owner-only) or `cv agent perms`.
- **Local-only vault mode (`AUTH_PROVIDER=local` + `ORG_PROVIDER=local`).** No Firebase/Firestore. `LocalAuthProvider` (`auth/local.ts`) trusts any non-`cv_` request on localhost as `uid: local-owner`; `LocalOrgProvider` (`org/local.ts`) serves ONE workspace (`RCOM_LOCAL_WS`, default `local`). The daemon **binds 127.0.0.1** in local mode — that loopback bind is what makes open-localhost safe; do not change it. cv_ agent tokens are stored/verified in SQLite `api_keys` (`auth/local_apikeys.ts`, table created via `setLocalApiKeyDb` at boot — there is intentionally NO formal schema-version migration since it's local-only) instead of Firestore; the auth middleware's `localApiKeys` flag (set from the env in `server.ts`) picks the path. Local agent keys are minted/listed via the daemon route `/local-keys` (the SQLite counterpart to the cloud Next.js `/api/orgs/{id}/api-keys`). Requires `STORAGE_PROVIDER=sqlite`. Scaffold + run with `cv init`. Smoke: `proto/scripts/daemon-local-smoke.ts`.
- **`metisos-prod` Firestore, not `cedar-fragment-408805`.** The older project rejects writes to non-default databases with `PERMISSION_DENIED: requires billing`. Always use `metisos-prod` (default DB) + `/root/agentpattern/metisos-prod-firebase-adminsdk.json`.
- **STORAGE_PROVIDER chooses the backend; routes don't know which is live.** Default `sqlite` (self-host); `mongo` for cloud. The factory at `proto/src/storage/factory.ts` instantiates one provider on boot; `proto/src/middleware/storage.ts` attaches it as `req.storage`. NEVER import `better-sqlite3` or `mongodb` from a route/middleware — it breaks the abstraction. If you need data, add a method to `StorageProvider` (proto/src/storage/types.ts) and implement it in both `sqlite/provider.ts` + `mongo/provider.ts`.
- **Atlas Vector Search is intentionally NOT used.** The shared Meridian cluster's FTS-index quota is exhausted on the M0 tier. Vector search is **in-process cosine** over `embedding: number[]` arrays stored in Mongo. Fast enough for ~100k artifacts/workspace; past that, swap `runVector()` in `hybrid.ts` for hnswlib-node or Qdrant. Don't try to wire `$vectorSearch` — it will fail at `init()` against the current cluster.
- **Mongo creds live in Meridian's env.** `/root/meridian/.env.local` has the Atlas connection string for `cluster0.ba8ihxq.mongodb.net`. CV uses database `contextvault_db` (Meridian uses `meridian_db`) on the same cluster. CV's `proto/.env.local` is gitignored (`proto/.env*` in `.gitignore`) and holds the URL-encoded password.
- **FUSE is a self-host-only feature.** `proto/src/fuse/mount.ts` is a kernel mount; it needs the local SQLite + blob filesystem. The Mongo daemon skips FUSE setup (see `proto/src/index.ts` — `MOUNT && storageRes.legacyDb && storageRes.legacyBlobs`). A future product surface for "FUSE-mount a cloud workspace" would be a separate local gateway daemon, NOT a Mongo-side feature.
- **Peer sync is SQLite-only too.** Same reason as FUSE — `proto/src/peer.ts` takes raw `db` + `blobs`. The Mongo-mode HA story is Change Streams (v2), not the peer-sync path.
- **Workspace-scoped actors changed the auth flow.** Previously `authMiddleware` did `INSERT OR IGNORE INTO actors` at request time (actors were global). Now actors are per-workspace, so `orgMiddleware` does `req.storage.upsertActor(orgId, ...)` after the workspace is resolved. If you're adding a new admin route that doesn't go through `orgMiddleware`, you have NO actor row in scope — either require X-Org-Id and bootstrap yourself, or route through the org-scoped path.
- **API key path now uses the StorageProvider too.** `projectGrants` in `proto/src/auth/apikey.ts` takes a `StorageProvider` + `workspaceId`. The legacy `projectGrantsLegacySqlite(db, ...)` variant is kept for any not-yet-refactored caller. New callers should use the storage-aware version.
- **`AUTH_PROVIDER=test` + `ORG_PROVIDER=test` are local-only escape hatches.** They accept `Bearer test:<uid>` (optionally `:<orgId>`) and treat every caller as the owner of every workspace. Enables HTTP-level smoke without Firebase. They are loud-named (`test_provider.ts`) and refuse to ship in production by convention only — DO NOT set these in any prod env file.
- **The Sqlite `actors` table never had a `workspace_id` column.** It still doesn't. SqliteStorageProvider's `getActor`/`listActors`/`upsertActor` IGNORE the `workspaceId` arg (it's there for interface uniformity). In SQLite mode, actors are global across workspaces — same behavior as today. In Mongo mode, actors are workspace-scoped. This is a known asymmetry; refactoring SQLite to per-workspace actors would require a V7 schema migration and isn't yet justified.
- **Single-owner is gone — every workspace has a `members` subcollection.** `workspaces.userId` is preserved for back-compat but the canonical "is this user a member?" check reads `workspaces/{id}/members/{uid}`. `proto/scripts/migrate-workspaces-to-members.ts` was run 2026-05-10 to backfill the 5 existing workspaces. New code should query the subcollection (via `provider.getMemberRole`), not `userId`.
- **API token vs Firebase token — the daemon forks on prefix.** `Bearer cv_*` → API-key path (Firestore lookup, declared grants projected into SQLite). `Bearer eyJ*` → Firebase ID-token path (auto-grant read+write to any member). Both resolve to a `req.auth.uid` the rest of the daemon treats identically.
- **Agents (API keys) get scoped grants, NOT workspace-wide.** The org middleware's auto-grant is SKIPPED for `req.auth.kind === "api_key"`. Their grants come from the apiKey doc's `grants[]` array, projected into SQLite on first request per session.
- **Drive imports need a Google Picker step.** Arcade's OAuth grants `drive.file` scope (per-file access only). `SearchFiles` returns 0 until the user opens `GenerateGoogleFilePickerUrl` and explicitly grants files. The Import view handles this — don't expect generic Drive browsing to work.
- **`@inquirer/prompts` is the menu library**, not commander or `inquirer` (the older v8 package). They have different APIs. The interactive CLI menu uses `select` + `input` from `@inquirer/prompts`.
- **CLI tokens are workspace-bound.** `cv login` creates a token for ONE workspace. To use multiple, run `cv login` per workspace; `cv use <orgId>` switches the active one. Credentials JSON stores them all keyed on orgId.
- **`useSearchParams` requires Suspense in Next 16 prod builds.** Caught during PR-F.1. Three pages wrap their content in `<Suspense>`: `(auth)/sign-in`, `(auth)/sign-up`, `accept-invite`, `device`. New pages using it must do the same.
- **React 19 `react-hooks/refs` lint forbids writing to `ref.current` during render.** `viewRef.current = view` directly in the function body errors with "Cannot update ref during render." Move the assignment inside `useEffect(() => { ref.current = x; }, [x])`. Caught by eslint only — tsc lets it through.
- **CV catalog HTTP-response field names differ from internal types.** External HTTP consumers (e.g. agentpattern's `cv_*` tools) only see JSON, and any drift between in-process TypeScript types and serialized field names is a silent bug — invisible to CV-internal callers like `proto/src/routes/chat.ts` that read the typed result directly. Memorize:
  - `GET /api/cv/catalog` → `{departments: [{**name**, artifact_count}], …}` — `name`, NOT `dept`.
  - `GET /api/cv/catalog/dept/:dept` → `{folders, artifacts}`.
  - `GET /api/cv/catalog/folder/:path` → `{**subfolders**, artifacts}` — `subfolders` at folder depth, NOT `folders`.
  - `GET /api/cv/artifacts?uri=` → `{artifact, version, content, extracted}` — NESTED objects, not flat. `data.artifact.uri`, `data.version.version`.
- **LLM tool selection is description-driven, not runtime-driven.** Two anti-patterns burned a full session of "Context Vault is disconnected" debugging that turned out to be tool-routing, not transport:
  - `"Use AFTER cv_search to fetch the contents of a relevant hit"` in cv_read's description trained the LLM to always search first; cv_read got skipped even when the URI was already in hand from cv_list.
  - `"Use this BEFORE answering"` in cv_search dominated peer tools entirely.
  - Output-level nudges win over schema descriptions when they're right at the decision point. Appending `"Each 📄 line above is a complete artifact URI. To fetch the content, call cv_read with that URI — no cv_search step needed."` to cv_list output was the fix that worked.
- **LLM error-message paraphrasing masks transport reality.** Generic errors like `"Search failed (500): ..."` get summarized by the LLM as "the connector is broken" even when the connection is fine. Every transport error from external CV consumers should lead with `"Context Vault IS connected — this is a <X>-side error, not a connection issue."` Reserve the literal "not connected" wording for the genuine no-connector case.
- **Two PRDs, only one is current.** `prd.md` is the original tier-A/B-validation plan. It is **superseded** by `newprd.md` (graph filesystem, no tiers). If you find yourself reading `prd.md` for a current decision, stop and switch.
- **Don't reintroduce tiers.** `newprd.md` explicitly drops them ("No tiers. No thermal metaphors. No auto-loading."). Christian cut them deliberately. Never propose adding them back unprompted.
- **Don't modify `harness.py`, `eval_tasks.py`, or the metric formula** unless explicitly running a brand-new research program. The whole point of the ratchet loop is that the harness is fixed.
- **Brand naming is settled but dual-meaning.** "Context Vault" is both the platform brand AND the storage substrate component. Don't propose renaming MetisOS Operators / ADP / Rosetta — those names stay.
- **Phase 1 `filesystem.py` constraints don't apply to the prototype.** Phase 1 was constrained to single-file, no SQLite, no binary, ≤2000 lines. The prototype (`proto/`) intentionally drops these constraints — it uses SQLite and stores binaries as content-addressed blobs.
- **ContextSync is not a black-box external dependency.** The unification thesis is that RCOM *is* the local FUSE-mounted embodiment of ContextSync — same blobs, same SQLite, no delegation hop. If `newprd.md` reads otherwise in places, treat the prototype's behavior as the source of truth.
- **Image files in repo root** (Capture.PNG, ChatGPT Image..., Screenshot...) are deck/demo assets, not project files. The `OneDrive/` directory is similarly external.
- **`docs/philosphy.md` lists 7 runtime verbs; the dashboard image lists 5 reasoning-loop verbs.** This is a known unreconciled inconsistency — flag it before quoting either as canonical.
- **Operators need `GROQ_API_KEY`** in the environment. The chat route also expects it.

## Agent Notes

<!--
  AGENTS: Append learnings below this line.
  Format: ### YYYY-MM-DD | agent-name
  Humans curate this section periodically.
  Rules: Agents may only append new entries and must include a timestamp and identifier.
-->

### 2026-05-09 | claude-opus-4-7

Initial Rosetta population. Five modules created: `autoresearch`, `proto-daemon`, `proto-operators`, `format`, `docs-map`. Source surveyed: 5,250 lines TS in `proto/`, 1,530 lines Python in the autoresearch tier, 3,644 lines of docs. The Phase 1 / production split is the most important boundary in the repo — agents should orient on that first.

### 2026-05-10 | claude-opus-4-7 — dashboard PLAN Phase 3 done

URI parser, GET /edges/all, operator schema, `metis-chat-agent` → `metisos` rename all shipped.

**New code:** `proto/src/uri.ts` + `uri.test.ts` (10 tests, all pass — `npx tsx --test src/uri.test.ts`). `proto/src/routes/workers.ts` (`/workers`, `/operators`, `/agents` — auth-only, mounted at root in server.ts). `proto/scripts/migrate-rename-chat-agent.ts`.

**Schema:** `actors` gained `description`, `watch_pattern`, `last_seen_at`. `actor_type` CHECK constraint dropped (validated in route code). New `agent_invocations(id, actor_id, started_at, finished_at, latency_ms, ok, error)` table. Fresh DBs get the V2 shape directly via `CREATE TABLE IF NOT EXISTS`. Existing V1 DBs are auto-migrated on `openDb` via a `pragma user_version`-gated `migrateToV2` helper that rebuilds the actors table without the CHECK and ports old rows. Migration is idempotent (skips when description column already exists or user_version >= 2).

**Operator runtime:** `chat.ts` now registers `metisos` as `actor_type='operator'` with `watch_pattern='ctx://**'` and runs a 30s heartbeat (`setInterval(...).unref()` so it doesn't block process shutdown). Heartbeat updates `last_seen_at` directly via SQLite — no HTTP loop. The `/operators` endpoint shows online status if `last_seen_at` is within 90s.

**Renames + migration:** `metis-chat-agent` is gone everywhere in new code. The `migrate-rename-chat-agent.ts` script handles existing DBs: rewrites `author_id`/`actor_id` in versions/edges/provenance/grants/agent_invocations, then merges or relabels the actor row. Handles the case where `metisos` already exists (likely — `ensureChatAgent` in `chat.ts` runs every daemon boot and INSERTs metisos).

**compliance-scan-bot:** updated registration body uses `actor_type:'operator'` and `watch_pattern`, and now sends 30s heartbeats to `/actors/:id/heartbeat`. Still broken end-to-end pending peer-auth (it HTTP-talks to the daemon and Phase 1's Firebase auth blocks it). Schema is correct for when peer-auth lands.

**`/edges/all`:** workspace-wide edge listing. Permission-filters on both endpoints, paginates via `?limit=&cursor=` (rowid). Phase-4 dashboard graph view depends on this.

**Smoke verified on a fresh DB:** schema matches V2 (`description`/`watch_pattern`/`last_seen_at` columns present, `user_version=2`, `agent_invocations` exists), `metisos` auto-registered as operator with `last_seen_at` populated, all five new endpoints (/workers, /operators, /agents, /actors/:id/heartbeat, /edges/all) properly 401 without auth, /health stays public, typecheck exit 0, URI parser tests 10/10.

### 2026-05-09 | claude-opus-4-7 — dashboard PLAN Phase 2 done

Org-as-tenant primitive shipped. New code: `proto/src/org/{types,firestore,null,factory}.ts`, `proto/src/middleware/org.ts` (with `uriBelongsToOrg` helper), `proto/scripts/migrate-acme-to-demo-org.ts`, `proto/scripts/seed-demo-org.ts`. `firebase-admin` import discipline holds: `grep -r firebase-admin proto/src/routes proto/src/middleware` returns nothing — only `proto/src/auth/firebase.ts` and `proto/src/org/firestore.ts` touch it.

`server.ts` mounts `orgMiddleware` on artifact-touching routes (`/artifacts`, `/edges`, `/subscriptions`, `/provenance`, `/chat`) AFTER auth. `/actors` and `/permissions` are auth-only (global admin). The middleware reads `?org_id=` or `X-Org-Id`, falls back to the user's own org, then to `RCOM_DEMO_ORG_ID`. Demo orgs (`isDemo: true`) are read-only at the middleware level — POST/PUT/PATCH/DELETE return 403 with a friendly message unless the actor is the configured `demoCuratorUid`.

URI scope is enforced inside every authenticated route: writes that don't match `ctx://{req.org.id}/...` return 400 `uri_org_mismatch`. `provenance` queries are auto-scoped via `LIKE ctx://{org}/%`. SSE `subscriptions/stream` accepts relative or absolute patterns and rejects cross-org `ctx://` prefixes.

Env model:
- `AUTH_PROVIDER=firebase|null` (default firebase) + creds (`GOOGLE_APPLICATION_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`).
- `ORG_PROVIDER=firestore|null` (default firestore) + `FIRESTORE_DATABASE_ID=firestore-native` (the named DB; agentpattern uses the same name).
- `RCOM_DEMO_ORG_ID` (default `ws-demo-acme`) — what new sessions land in when the user has no own org.
- `RCOM_DEMO_CURATOR_UID` — only this uid may write to demo orgs. Unset = nobody can.
- `RCOM_MOUNT_ORG` (renamed from `RCOM_ORG`; falls back to `RCOM_ORG` for transition) — FUSE mount org.

**Workspace shape mirrors agentpattern's** (`workspaces/{ws-{ts36}-{rnd6}}` doc with fields `userId`, `name`, `description`, `goals`, `skills[]`, `operatorIds[]`, `createdAt`, plus our new `isDemo`). Single-owner per workspace v1; getOrgsForUser returns own + any demo. Use `setDoc(..., {merge:true})` semantics in seed-demo-org.ts so agentpattern's existing fields aren't clobbered.

**Operator runs (NOT auto-executed):**
1. `RCOM_DEMO_CURATOR_UID=<christian-uid> npx tsx proto/scripts/seed-demo-org.ts` — creates the Firestore demo workspace doc (touches shared agentpattern Firestore — needs explicit user).
2. `RCOM_ROOT=<vault-path> npx tsx proto/scripts/migrate-acme-to-demo-org.ts` — rewrites all `ctx://acme/...` → `ctx://ws-demo-acme/...` in SQLite. Idempotent. Demo read-only is enforced at middleware level — script does NOT revoke grants.

**Caveats / known regressions (still punted from Phase 1, plus new):**
- `proto/src/peer.ts` and `proto/src/ui.ts` still send `X-Actor-Id` — expected to 401. New under Phase 2: peer sync would also need an `X-Org-Id` channel. Both punted to a future "peer auth" mini-phase.
- `examples/start-demo.sh` and `examples/seed-metisos-org.sh` use `ctx://acme/...` URIs and `X-Actor-Id` headers — fully broken. Phase 7 retires them; Phase 4 dashboard replaces the demo flow.
- `req.org` typing flows through Express's global namespace augmentation in `middleware/org.ts`. Routes use `req.org!.id` non-null assertion since the middleware guarantees presence.
- ContextSync URIs in production now look like `ctx://ws-mz4kf2-a8xs9p/engineering/...` — ugly but consistent with agentpattern. Risk #4 in `PLAN_dashboard_integration.md` (workspace slug field) is still open.

Smoke verified: daemon boots cleanly with both providers, Firestore connects via the named DB, all gated routes 401 without auth, /health stays public, typecheck exit 0. Real org-scoped behavior (member 200, non-member 403, demo write 403, valid token auto-provisions actors row) requires a live Firebase ID token + the demo-org Firestore doc — defer to Phase 4 integration.

### 2026-05-09 | claude-opus-4-7 — dashboard PLAN Phase 0 + Phase 1 done

Phase 0 (`proto/web/` Next.js scaffold + Apache-2.0 LICENSE + Firebase web port) was completed earlier in the day at 21:35–21:38; Phase 1 (daemon auth refactor) shipped this session.

New code: `proto/src/auth/{types,firebase,null,factory}.ts` and `proto/src/middleware/auth.ts`. `proto/src/server.ts` now mounts `authMiddleware` ahead of every router except `/health` and the legacy `/` UI. `firebase-admin` is the only dep added; it's only imported from `proto/src/auth/firebase.ts` — routes and middleware never import it, which is the seam the plan calls out for self-host (BYO auth) builds.

Boot env: `AUTH_PROVIDER=firebase` (default) + `GOOGLE_APPLICATION_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS=<path>` + `GCP_PROJECT_ID`. `AUTH_PROVIDER=null` boots a stub provider that always 401s — used by the abstraction-holds smoke test. Service-account JSON for dev: `/root/agentpattern/cedar-fragment-408805-firebase-adminsdk-fbsvc-260a332bba.json` (do NOT copy into the repo).

Auto-provision: middleware runs `INSERT OR IGNORE` into `actors` keyed on Firebase uid (actor_type='human', name=email or uid) on every request. The Firebase uid IS the human's vault identity; permission grants reference it directly.

**Known regressions (deliberately punted, NOT bugs):** `proto/src/peer.ts:23` and `proto/src/ui.ts` (5 fetch calls) still send `X-Actor-Id` and will get 401 against the new daemon. Peer sync needs a separate auth path (shared peer secret or service-account token) — its own mini-phase. The legacy `ui.ts` dies in Phase 7. `examples/start-demo.sh` end-to-end demo will not work until Phase 4 (Next.js dashboard).

**Browser SSE caveat:** `EventSource` can't set `Authorization` headers, so the dashboard (Phase 4) will need a polyfill, an auth cookie, or a token-in-querystring scheme for `/subscriptions/stream`. Marked with a comment in `subscriptions.ts`.

### 2026-05-10 | claude-opus-4-7 — Lobby + Arcade bulk import + Team Members + API tokens + CLI + Self-host (PRs A–F)

Six-PR session that took the dashboard from "single-tenant Phase-4 shell" to a real multi-member product with headless agent auth, a published-ready CLI, and a self-host bundle.

**PR-A (Lobby + Demo):** rewrote `/orgs` from a workspace list into a greeting page with workspace cards (showing artifact/dept/edge counts), a "Try the demo" CTA, and a real ASCII-banner lobby. Demo workspace `ws-demo-acme` seeded with 100 Helios Robotics artifacts across 5 departments + 71 typed edges + 30 provenance entries + 4 demo actors. Bodies generated by Haiku 4.5 from a hand-written manifest (`proto/scripts/seeds/demo-manifest.ts`), cached to disk so re-runs are free. ~$0.30 in Anthropic spend. `org` middleware bug found: demo readers had no grants → 0 artifacts visible. Fix: `ensureGrant(uid, orgId, "read")` for any auth user visiting a demo org.

**PR-B (Arcade bulk import):** `@arcadeai/arcadejs` SDK, reusing agentpattern's `ARCADE_API_KEY`. Per-org connector model (workspaces/{id}/connectors/{type}), bound to owner's email as the Arcade `user_id`. New `/import` view with connector picker → OAuth popup → file browser → destination picker → background import job. Hit two real-world issues:

1. `GoogleDrive.ListFiles` was renamed/removed from Arcade — `SearchFiles` with `query: "*"` is the new pattern.
2. Arcade's OAuth grants `drive.file` scope (per-file only). `SearchFiles` returns 0 until the user runs `GenerateGoogleFilePickerUrl`. Wired the picker as an explicit step in the empty-state UI.

**PR-C (Team Members):** `members` subcollection at `workspaces/{id}/members/{memberId}`. Email invites via Resend (borrowing Atlas's `re_P3F1...` key, sender `Context Vault <noreply@metisos.co>`). Migration script ran against `metisos-prod` — 5 workspaces, 5 owner member docs created. Renamed "Workers" → "Team Members" everywhere; route `/workers` → `/members`. The old per-actor-grants UI was renamed `PermissionsTab` since the new `MembersTab` is now the canonical roster + invite form. Workspace `userId` field preserved for back-compat but daemon membership reads `members/{uid}` via `provider.getMemberRole` with a 60s LRU cache.

**PR-D (API tokens):** `cv_<base64url>` opaque tokens (32 random bytes), SHA-256 hashed at rest, 12-char prefix surfaced in UI. Firestore `apiKeys` subcollection. Daemon auth middleware now forks on the `Bearer cv_*` prefix → looks up via a 60s in-process cache, projects the apiKey's `grants[]` into the SQLite grants table on first use. The matching `members/{actor_id}` doc gets created at apiKey-create so agents show up alongside humans in Team Members. Cross-org token reuse is refused by the org middleware (req.auth.orgId must match).

**PR-E (CLI — `contextvault-cli`):**
- Commander.js entry with `@inquirer/prompts` for the **interactive menu** (no slash commands — user explicitly asked for arrow-key navigation).
- ASCII "CONTEXT VAULT" banner via Unicode block glyphs in copper accent.
- Device-flow auth: `cv login` auto-opens the browser (via `open`) to `/device?code=ABCD-1234` (code prefilled). User signs in via Firebase, picks workspace, approves. Server creates apiKey with `member_type: 'human'`, returns raw token. CLI polls `/api/cli/token` and persists at `~/.contextvault/credentials.json` (chmod 600).
- Commands shipped: `login`, `logout`, `whoami`, `workspaces`, `use`, `ls`, `cat`, `push`, `push-folder`, `watch`, `agent register/list`, `daemon start`, `menu`.
- `cv watch <dir> --to <vault-path>` — chokidar-driven local file sync. State at `~/.contextvault/watch/<org>/<hash>.state.json` tracks mtimes so restarts skip unchanged files. `--once` for one-shot, `--dry-run` for log-only.

**PR-F (Self-host):** Next.js `output: 'standalone'` configured (caught and fixed missing Suspense boundaries on `sign-in`/`sign-up`/`accept-invite`/`device` while doing the prod build). Daemon `proto/package.json` renamed to `contextvault-daemon` with a `bin` entry + shebang on `src/index.ts`. Multi-stage Dockerfile builds daemon + Next standalone + slim runtime with tini for signal propagation; `docker-compose.yml` mounts a `cv-data` volume for `/data`. `cv daemon start` spawns both processes locally — resolves the daemon binary + Next bundle from installed packages, explicit flags, or in-repo dev paths. `docs/SELFHOST.md` covers Docker + bare-metal install, Firebase setup, env reference, backup snippets, upgrade path, v1 limits (still cloud Firebase; local-only is v2).

**SDK tab overhaul:** completely rewrote `proto/web/app/(app)/orgs/[orgId]/(views)/sdk/page.tsx`. Four tabs now: **CLI** (install, login, daily use, agents, command-reference table, files-on-disk), **REST API** (auth, 11 endpoint groups, error shape), **Code (cloud)** (TS quickstart updated to mention cv_ tokens too), **Self-host** (Docker + CLI install + code example + v1-capabilities chart).

**`/auth/cli` magic-link pattern** (from agentpattern, ported in PR-E): auto-open the browser at a URL with the session code embedded — user just signs in. Fallback code shown for headless machines. Not Firebase email-link auth — that's still on the deferred list (the user asked for it but agentpattern's "magic link" is actually session-based browser auth, which is what we ended up with).

**Outstanding from this arc (gated, not blocked):**
- `npm publish contextvault-daemon@0.1.0` + `contextvault-cli@0.1.0` — tarballs built (`proto/*.tgz` and `cli/*.tgz`), npm token in `/root/.npmrc` is expired
- Docker image build + push — no Docker daemon on this host
- PR-B.7 Drive import live test — needs user OAuth interaction
- Local-only self-host (no Firebase) — explicitly deferred to v2 per plan doc

Full release checklist with commands: `docs/RELEASE.md`.

**Smoke status:** typecheck + lint clean across daemon (`proto/`), web (`proto/web/`), CLI (`cli/`). Next.js standalone build succeeds (16 routes static or dynamic as expected). CLI built artifact runs (`node cli/dist/index.js --version` → `0.1.0`). Demo workspace data + members APIs verified live against `metisos-prod`. Live end-to-end test of human-invite flow + cv_ token from a curl is still pending.

### 2026-05-11 | claude-opus-4-7 — Design unification + MetisOS integration + personal vaults + Workspace exports (PRs H–J + post-J fixes)

Big arc that pulled Context Vault into the MetisOS family — visually, identity-wise, and via real plumbing.

**PRs H — Design unification.** Landing page editorial pass (full-width, "cv" serif tile logo, cream/ink palette, Powered-by-MetisOS footer). Lobby split into Personal / Organizations / Demo sections. Dashboard `ThemeToggle` (sun/moon). After Christian pointed at the agentpattern repo, tokens were re-synced to MetisOS exactly: bronze `#B68C5A`, cream `#F6F3EC`, ink `#1A1612`, gold-glow `#E8C794`. Memory `reference_metisos_design_tokens.md` captures the canonical values. Dark mode is intentionally **cool-neutral** (`#0B0B0D`/`#131317`/`#1A1A20`) with bronze providing the warmth — earlier "warm coffee" dark mode was a wrong turn that fights the accent.

**PR-J — MetisOS ↔ Context Vault integration.** Six phases, **two repos, ~13 commits, e2e smoke green against production**. The whole thing is in `docs/PLAN_metisos_cv_integration.md` + `docs/STATUS_metisos_cv_integration.md`. Key wins:

  - **Cross-app trust pattern**: both apps share Firebase project `metisos-prod`. A Firebase ID token minted in agentpattern verifies cleanly inside CV's `verifyBearer` — same Admin SDK, same project. No OAuth needed for cross-app server-to-server calls; just forward the user's ID token. See `proto/scripts/cross-app-smoke.ts` for the canonical proof.
  - **`source` field on every API key**: `dashboard | cli | metisos | self-host`. Legacy keys default to `dashboard`. Lets the admin UI group connections by app.
  - **`workspace_type` field + personal-workspace auto-bootstrap**: every user gets a deterministic personal workspace (`ws-personal-{uid[:12]}`) on first `GET /api/orgs` hit. Idempotent via Firestore `.create()` — concurrent tabs race-safely collide on "already-exists." Personal vaults read as "spaces" everywhere instead of "departments"; empty personal vaults get a friendly first-run panel offering 5 starter spaces (`inbox/`, `notes/`, `drafts/`, `projects/`, `reading/`).
  - **Connector type `contextvault`** registered in agentpattern's `/api/connectors/types`. Self-contained connect modal (`components/ContextVaultConnectModal.tsx`) with workspace picker + grant scope (read-only default). POST to `/api/connectors/contextvault` forwards the user's Firebase ID token to CV, mints a scoped `cv_xxx` operator key, stamps `source=metisos`, stores in Firestore `connectors` collection (per-user, same pattern as telegram).
  - **Four CV tools** in `lib/agent/tools/contextvault.ts`: `cv_search`, `cv_read`, `cv_list`, `cv_push`. Read the cv_ token by userId; call `https://contextvault.metisos.co/api/cv/*`; errors surface as `ToolResult` messages so the model can self-correct.
  - **CV proxy at `/api/cv/*` now passes `Bearer cv_*` tokens straight through** to the daemon without Firebase verify (the cv_ branch in `proto/web/app/api/cv/[...path]/route.ts`). Required for the agentpattern tools to reach the public CV hostname.
  - **Per-operator attribution is v2** — today all of a user's operators share one `op-metisos-{uid[:12]}` actor on CV. Real per-operator requires threading `operator_id` through `ExecuteToolContext` — agentpattern runtime change.

**Workspace export (Docs / Sheets) shipped in commit `a5f625d`.** Arcade's `GoogleDrive.DownloadFile` refuses Google-native files (they have no binary form — they live in Google's database, must be `/export`ed). New path:

  - Google Doc  → `GoogleDocs.GetDocumentAsDocmd`  → markdown (`.md` extOverride)
  - Google Sheet → `GoogleSheets.GetSpreadsheet`   → CSV via `spreadsheetToCsv()` walking the cell grid
  - Slides / Forms / Drawings → still `status: "skipped"` with a friendly "convert to PDF" message (no Arcade tool path yet)
  - Anything else → `GoogleDrive.DownloadFile` (unchanged)

The dispatch lives in `fetchSourceContent()` in `proto/web/lib/import-runner.ts`. Two sentinel error classes (`IngestSkip`, `IngestFail`) let per-mime helpers express the right status without manual plumbing. `looksLikeArcadeError()` catches the case where Arcade returns 200 with an error object in `output` — caught before `normalizeDriveOutput` could JSON-stringify the error into an artifact.

**Other UX polish from this arc:** node drag-and-pin in `GraphView` (alt-click to release); browser tab favicon swapped from the Vercel default to a `cv` tile (multi-size PNG since Turbopack rejected our `.ico` for not being RGBA); landing nav links rerouted (Docs/Self-host/CLI go to npm or the contextsync-protocol repo since `contextvault` is private); landing hero CTA renamed to "Read the open spec" pointing at `github.com/metisos/contextsync-protocol`; lede rewrite ("One source of truth for the documents your team writes and the context your agents read…"); chat suggested prompts now derived from workspace state — `buildSuggestions(org, artifacts)` looks at top-dept, most-recent artifact, workspace_type to generate 3 grounded chips per workspace.

**Files dropped during this arc:**
- `proto/web/app/favicon.ico` — replaced by `app/icon.png` (RGBA) + `app/icon.svg`. Turbopack's image decoder is strict.

**Plan + status docs (this arc):**
- `docs/DISCUSS_metisos_contextvault_integration.md` — pre-J exploration
- `docs/PLAN_metisos_cv_integration.md` — the J-series plan
- `docs/STATUS_metisos_cv_integration.md` — closure / e2e green
- `docs/PLAN_uniform_app_aesthetic.md` — H-series plan (mostly superseded by the agentpattern token alignment)
- `docs/PLAN_public_repo.md` — proposed open-sourcing strategy; "link to contextsync-protocol from landing" was the decided path

### 2026-05-13 | claude — Operator↔CV integration matured (multi-workspace, per-operator identity, tool-routing lessons)

Almost entirely an agentpattern-side arc, with one new CV-side doc (`docs/CV_OPERATOR_CONNECTION.md`). What's worth carrying back here:

**Integration state.** The connector is now multi-workspace (`config.workspaces[]`), per-operator (CV `actor_id = operatorId`, `display_name = operatorName`, so reads/writes attribute to the DO by name in Team Members + Provenance), and resilient (read-time legacy shim, defensive shape checks). Five tools: `cv_workspaces`, `cv_search`, `cv_read`, `cv_list`, `cv_push` — all accept optional `workspace_id` with case-insensitive name fallback. The system prompt injection in agentpattern lists accessible workspaces by human name → ws-id, so the LLM can map "Metis Analytics" → `ws-mngwr1n8-uhqfgq`.

**CV-side discoveries (HTTP-consumer perspective).** Captured as new Gotchas above. Workspace-root catalog returns `departments[].name` (not `.dept`); folder-level returns `subfolders` (not `folders`); `GET /artifacts?uri=` returns NESTED `{artifact, version}` not flat. CV's in-app chat at `proto/src/routes/chat.ts` is structurally immune to this because it reads the typed result in-process — only HTTP consumers get bitten.

**Tool descriptions matter more than runtime fixes.** Full session of "Context Vault is disconnected" debugging turned out to be tool-routing, not transport. cv_read's description said "Use AFTER cv_search" → LLM always searched first, gave up when search returned 0 hits even with a URI in hand from cv_list. cv_search's "Use this BEFORE answering" dominated peer tools. Output-level nudges next to the data ("Each 📄 line above is a complete artifact URI. To fetch the content, call cv_read with that URI") were what finally flipped the iteration sequence. Captured as a Gotcha.

**Production debug loop (PM2 + GH webhook).** agentpattern's `metisos` PM2 process runs `.next/standalone/server.js`. Push → GH Actions → webhook → rebuild + restart, ~2.5min. To verify a deploy: `grep "<unique-string>" /root/agentpattern/.next/server/chunks/*.js`. To diagnose tool routing: `pm2 logs metisos --lines N --nostream --raw | grep -E "AgentLoop|cv_"`. These shortcuts cracked the cv_read mystery — without log-driven evidence I'd still be "fixing" runtime bugs that didn't exist.

**Outstanding v2.** Today's `connectors/{uid}__contextvault` doc is keyed by USER. When agentpattern supports multiple operators per user, the schema needs to become `connectors/{uid}__{operatorId}__contextvault`, and the agent runtime needs `operatorId` in `ExecuteToolContext` (today only `userId` is there). Schema is small; runtime threading is the work.

### 2026-05-13 | claude — Graph canvas pan/zoom + click-to-inspect + Uploads vocab pivot

Two UX issues fixed in one session, both gated behind explicit plan-then-code with `docs/PLAN_graph_canvas.md`.

**GraphView — infinite canvas.** The graph was viewport-clamped: physics ticks and drag both bounded positions to `[padX, size.w − padX]`, so "drag this group to the right" had nowhere to go. Now nodes live in world coords, and the three rendered `<g>` groups (containment edges, typed edges, nodes) sit inside one transform group `transform="translate(tx,ty) scale(s)"`. Viewport state `{tx, ty, scale}` persists per workspace at `cv-graph-view-{orgId}` in localStorage. Pan = space-drag on empty canvas. Zoom = ⌘/Ctrl-wheel toward cursor (`Math.exp(-deltaY * 0.01)`, clamped to [0.2, 3]). Plain wheel = pan-by-delta (right for trackpad two-finger swipe AND mouse wheel). Pinch = two pointers anchored to their midpoint. Position clamps loosened to ±10,000 world units in both the pre-stabilize and per-tick loops (loosening only one fails — nodes get yanked back). Wheel handler MUST register with `{passive: false}` and `preventDefault()` to stop page scroll. Wrapper needs `touchAction: "none"`. Background grid pans via `backgroundPosition` and scales via `backgroundSize`. New Fit + Reset toolbar buttons; bottom-right hint chip reads `space-drag pan · ⌘-wheel zoom · pinch`.

**GraphView — click semantics.** Artifact clicks no longer auto-open the doc viewer. The click sets `selectedUri` only — DetailPanel slides in and the user clicks its existing primary "Open" button (`DetailPanel.tsx:83-90`) to load the doc. Protects against accidental loads when graph-browsing.

**Uploads — `workspace_type` pivot.** The Uploads view still said "department" everywhere even in personal vaults. Now gated on `org.workspace_type === "personal"`: field label, select prompt, "+ New …" option, custom-input placeholder (`inbox, notes, drafts, projects, reading` vs `engineering, sales, legal`), folder placeholder, drop-zone empty state, URI-preview hint. Storage untouched — variable is still `dept`, URI segment is still `ctx://{ws}/{dept}/{...}`. Pivot now applied across Sidebar, WorkspaceView, DepartmentsTree, FilesView, ChatPanel, AND Uploads.

**Lint discovery: React 19 ref-write rule.** `viewRef.current = view` directly in render body fails `react-hooks/refs`. Fix is to move into a `useEffect`. Captured as a Gotcha. eslint catches it, tsc doesn't.

**Smoke:** `tsc --noEmit` exit 0, `eslint` exit 0 on both touched files. No `npm run build` run this session per user request.

### 2026-05-18 | claude — StorageProvider + Mongo cloud backend + semantic layer (full ship)

End-to-end implementation across two parts: first the plan + cloud-side scaffolding, then routes + middleware + tests. Both committed in `e41580b` on main.

**What landed:**
- `StorageProvider` interface (`proto/src/storage/types.ts`) with `workspaceId` first on every method
- Two impls: `SqliteStorageProvider` (wraps existing modules) + `MongoStorageProvider` (Mongo + filesystem blobs; `BlobBackend` is pluggable for GCS later)
- Factory + `req.storage` middleware (`proto/src/middleware/storage.ts`)
- Embedding pipeline (`proto/src/embed/`) — Nomic v1.5 local via `@xenova/transformers`
- Hybrid retrieval (`proto/src/storage/mongo/hybrid.ts`) — RRF (k=60) of Mongo `$text` BM25 + in-process cosine
- Backend-agnostic catalog aggregator (`proto/src/storage/catalog_builder.ts`)
- Every route in `proto/src/routes/` refactored to call `req.storage.*`
- Auth + org middleware refactored to bootstrap workspace-scoped actors + grants via the provider
- `AUTH_PROVIDER=test` + `ORG_PROVIDER=test` for HTTP smoke without Firebase
- Migration tooling (`migrate-sqlite-to-mongo.ts` + `backfill-embeddings.ts`)

**Smoke status (all green against live Atlas):**
- `mongo-e2e-smoke.ts` — 18/18 StorageProvider methods
- `daemon-mongo-smoke.ts` — 17/17 HTTP endpoints
- `daemon-sqlite-smoke.ts` — 9/9 regression check

**Non-obvious choices worth carrying:**
- **In-process cosine, not Atlas Vector Search.** Quota hit on shared Meridian cluster. Linear scan is sub-100ms up to ~100k vectors per workspace. Swap-in for hnswlib-node or Qdrant is one function. See `proto/src/storage/mongo/hybrid.ts:runVector`.
- **Default text_extract for `text/*` uploads in the providers.** Was a bug initially — Mongo `$text` indexed only headline + first_paragraph, missing body content. Both providers now default `text_extract` to the raw UTF-8 content for `text/*` mime types so keyword search has a body to index.
- **Counter collection.** Mongo lacks `AUTOINCREMENT`. `proto/src/storage/mongo/provider.ts:nextSeq()` uses `findOneAndUpdate` with `$inc` on a `counters` collection keyed `{workspace_id}:{name}` to mint grant_ids, prov_ids, invocation_ids.
- **Multi-doc transactions on the write path.** `commitWrite` opens a Mongo session, calls `withTransaction` (requires replica set — Atlas is one), and commits artifact + version + provenance atomically. Falls back to non-transactional if running against standalone Mongo (extremely rare).
- **GCS blob write happens BEFORE the Mongo transaction.** Content-addressed by SHA, so an orphan from a failed Mongo commit is harmless (next write with same content reuses it; periodic GC sweeps unreferenced blobs).
- **Daemon stays on this machine in v1.** Stateless design (all state in Atlas + filesystem blobs) means "move to GCloud VM" is a 10-minute `git pull` + DNS flip when traffic justifies it. The big VM is kept warm, not deployed to yet.

**What's deferred (NOT in this ship):**
- GCS BlobBackend (interface ready; FilesystemBlobBackend in v1)
- Mongo Change Streams → cross-instance SSE (for daemon HA)
- Per-agent invocation stats in `/workers /agents` (currently zero — needs a per-actor stats query method)
- Per-region clusters / BYOK / sharding (enterprise demand-driven)
- Running migration against real `metisos-prod` workspaces (operational decision; script is ready)

---

<!-- rosetta:version:1.1 -->
<!-- rosetta:last-updated:2026-07-26 -->
<!-- rosetta:session:storage-provider-and-semantic-layer-full-ship -->
<!-- rosetta:next-review:after the first real customer workload hits the Mongo path (signups via the cloud daemon) — at that point we'll know whether per-tenant blob prefix dedup loss matters, whether catalog cache invalidation needs refinement, and whether the in-process cosine scan stays under 100ms at real workspace sizes -->

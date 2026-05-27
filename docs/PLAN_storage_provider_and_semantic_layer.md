# Plan — Storage Provider Abstraction + Semantic Layer

**Status:** Draft, awaiting sign-off
**Owner:** Christian
**Date:** 2026-05-18
**Predecessor:** in-conversation exploration (Meridian hackathon learnings, multi-tenancy discussion)
**Related:** `docs/PLAN_metisos_cv_integration.md` (operator integration; this plan inherits its actor model unchanged)

---

## Why this plan exists

Two converging needs:

1. **Semantic layer.** Agents (MetisOS Operators, third-party tools via the `cv_*` toolkit) need to query Context Vault by *meaning*, not just by `ctx://` path or BM25 keyword. Meridian (the Splunk hackathon repo at `/root/meridian`) proved the pattern: embeddings + vector index + hybrid retrieval (RRF fusion of BM25 + vector).
2. **Enterprise multi-tenant scale.** The product goal has shifted to "get people to start storing their data here." SQLite + local content-addressed blobs work brilliantly for self-host single-tenant — and have hard ceilings (single writer, single machine, single failure domain, no horizontal scale) that bite at multi-tenant SaaS scale.

The plan addresses both by introducing a **`StorageProvider`** abstraction with two implementations:

| Deployment | Storage | Blobs | Semantic |
|---|---|---|---|
| **Self-host** (laptop, single box) | SQLite (today's code) | Local filesystem | sqlite-vec (optional) or off |
| **Cloud** (`contextvault.metisos.co`) | **MongoDB Atlas** (managed) | **GCS bucket** | **Atlas Vector Search** (native) |

The same daemon code serves both deployments; the implementation choice is a `STORAGE_PROVIDER=sqlite|mongo` env var.

---

## Settled design decisions

Captured from conversation:

1. **Mongo, not Postgres.** Meridian validated Mongo for this team. Atlas Vector Search means one engine handles storage + semantic search (no separate pgvector or sqlite-vec system to operate). Schema flexibility maps well to typed-edge metadata.
2. **Atlas cloud, not self-hosted Mongo.** Atlas Vector Search is Atlas-cloud-supported; self-host is limited and operationally heavy. Free tier (M0) covers prototyping; M10 tier (~$60/mo) covers production for a long runway.
3. **GCS for blob bodies.** Not VM disk, not GridFS. Object storage is what scales (11 nines, $0.02/GB/month, geo-replicated, no ops). Content-addressed naming (SHA-256) maps trivially to object keys.
4. **Daemon stays on this machine** for v1. Stateless design (all state in Atlas + GCS) means daemon location is a deployment detail. nginx + PM2 + Let's Encrypt already configured here. The GCloud VM is kept warm as future home for HA or load-shedding.
5. **Pool multi-tenancy model.** Shared cluster, shared collections, `workspace_id` partition key on every document, compound indexes leading with `workspace_id`. Per-tenant database/cluster isolation is v2 (only when an enterprise customer demands it).
6. **GCS per-tenant prefix.** `gs://contextvault-prod/{workspace_id}/blobs/ab/cd/{sha256}`. Loses cross-tenant blob dedup (today's SQLite shares blobs across workspaces); gains clean per-tenant deletion + per-tenant IAM. Right tradeoff for multi-tenant SaaS — storage savings from dedup are tiny vs the isolation win.
7. **Self-host story preserved.** SQLite + local blobs is the default for `cv daemon start` / `docker compose up`. The semantic layer in self-host is optional (sqlite-vec extension if installed; otherwise FTS5-only search). Self-host customers do not need MongoDB.
8. **FUSE is a self-host-only feature.** FUSE is a local kernel-mount; cloud daemon has no FUSE surface. HTTP + SSE remain the cross-cutting interface. (Future: a small local FUSE-gateway daemon could mount a cloud workspace — out of scope here.)
9. **Embedding model: Nomic v1.5 local** via `@xenova/transformers` (same as Meridian). 768-dim, L2-normalized, Apache-2.0, runs offline. `EMBED_BACKEND=openai|gemini` env knob for users who'd rather pay than ship the ONNX weights.
10. **Hybrid retrieval is the default.** `/search` gets `mode=hybrid` as default; `mode=keyword` and `mode=vector` available as opt-outs. The existing `cv_search` tool contract that agentpattern Operators call stays — they just get better results.
11. **No separate agent_memory collection.** Meridian had one. CV's elegant version: Operators write their reasoning artifacts back to the Vault as first-class artifacts, which get embedded like anything else and surface naturally in future searches. Aligns with the "operators are stateful" memory.

---

## Architecture summary

```
                 contextvault.metisos.co
                          │
                          ▼
                ┌─────────────────────────┐
                │  THIS MACHINE           │
                │  nginx → PM2 → daemon   │
                │  (stateless Node.js)    │
                │                         │
                │  StorageProvider:       │
                │    mongo  (cloud path)  │  ← env: STORAGE_PROVIDER=mongo
                │  EmbedProvider:         │
                │    nomic  (default)     │  ← env: EMBED_BACKEND=nomic
                └────────┬────────────────┘
                         │
              ┌──────────┼──────────────┐
              │          │              │
              ▼          ▼              ▼
       ┌──────────┐ ┌──────────┐  ┌──────────┐
       │  Mongo   │ │   GCS    │  │ Firestore│
       │  Atlas   │ │  bucket  │  │ (unchanged)
       │          │ │          │  │  workspaces
       │ artifacts│ │ blobs/   │  │  members │
       │ versions │ │  per-ws  │  │  apiKeys │
       │ edges    │ │   prefix │  │  invites │
       │ grants   │ │          │  │  conn.   │
       │ prov.    │ │          │  └──────────┘
       │ events   │ └──────────┘
       │ + vector │
       │   index  │
       └──────────┘

   Future: GCloud VM = second daemon for HA, both pointing
   at same Atlas + GCS. Zero state migration to add.

   Self-host (separate code path, same daemon binary):
       ┌─────────────────────────┐
       │  Customer laptop / box  │
       │  daemon (StorageProvider│
       │  = sqlite)              │
       │   ↓                     │
       │  ctx.sqlite + ./blobs/  │
       │  + FUSE mount           │
       └─────────────────────────┘
```

---

## Multi-tenant design rules (non-negotiable)

The catastrophic multi-tenant bug is "forgot the `workspace_id` filter" — one missing `WHERE` and tenant A sees tenant B's data. Mitigation is structural, enforced by types and runtime assertions, not discipline:

1. **`workspaceId` is the first argument of every StorageProvider method.** No method exists that doesn't take it. The compiler refuses to let you write a query without it.
2. **Every Mongo document has a top-level `workspace_id`.** Every collection's primary index is compound, leading with `workspace_id`.
3. **Every Atlas Vector Search query uses `filter: { workspace_id }`** — pre-filter at index time (correct AND cheap), not post-filter in Node.js.
4. **Every result is asserted against the requested workspace** at the StorageProvider boundary. `assert(doc.workspace_id === workspaceId)` before returning. If a bug ever slipped through, the daemon throws before the data reaches the user.
5. **GCS keys are namespaced.** `{workspace_id}/blobs/ab/cd/{sha256}`. GCS IAM bindings can later restrict per-tenant access; deletion is `gsutil rm -r gs://.../{workspace_id}/`.
6. **No cross-tenant queries.** If a future feature needs to aggregate across tenants (e.g., admin dashboard), it goes through a separate admin-only path with explicit scope, not the regular StorageProvider methods.

---

## Mongo Atlas schema

Database: `contextvault_prod`. All collections live here.

### Collections

#### `artifacts`
```js
{
  _id: ObjectId,
  workspace_id: "ws-mngwr1n8-uhqfgq",      // partition key
  uri: "ctx://ws-mngwr1n8-uhqfgq/engineering/architecture.md",  // unique within workspace
  head_version: 7,
  created_at: ISODate,
  updated_at: ISODate,
  deleted_at: null,                        // soft delete
}
```
Indexes:
- `{ workspace_id: 1, uri: 1 }` unique
- `{ workspace_id: 1, deleted_at: 1, updated_at: -1 }` (list queries)

#### `versions`
```js
{
  _id: ObjectId,
  workspace_id: "ws-...",
  uri: "ctx://...",
  version: 7,
  blob_sha: "abc123...",                   // points to GCS object
  blob_size: 4823,
  blob_mime: "text/markdown",
  author_id: "op-metisos-abc",
  created_at: ISODate,
  yaml_frontmatter: { ... },               // parsed
  // Extracted metadata (today in extract_metadata.ts)
  name: "Architecture",
  headline: "System overview",
  first_paragraph: "Context Vault is...",
  doc_kind: "design",
  // Semantic layer
  embedding: [0.023, -0.441, ...],         // 768-dim, L2-normalized
  semantic_text: "Architecture\nSystem overview\nContext Vault is...",
}
```
Indexes:
- `{ workspace_id: 1, uri: 1, version: -1 }` unique
- `{ workspace_id: 1, author_id: 1, created_at: -1 }`
- Atlas Search index (for BM25): `name`, `headline`, `first_paragraph`, with field weights 4×/3×/2×.
- Atlas Vector Search index on `embedding`: 768-dim, cosine, `filter` field `workspace_id`.

#### `edges`
```js
{
  _id: ObjectId,
  workspace_id: "ws-...",
  source_uri: "ctx://...",
  target_uri: "ctx://...",
  edge_type: "cites" | "derives" | "supersedes" | "contains" | "implements" | "informed-by" | "flagged-for-review",
  confidence: 0.0–1.0,
  created_at: ISODate,
  created_by: "actor-id",
}
```
Indexes:
- `{ workspace_id: 1, source_uri: 1, edge_type: 1 }`
- `{ workspace_id: 1, target_uri: 1, edge_type: 1 }`

#### `grants`
```js
{
  _id: ObjectId,
  workspace_id: "ws-...",
  actor_id: "uid-or-op-id",
  pattern: "ctx://ws-.../engineering/**",
  ops: "read,write",
  created_at: ISODate,
}
```
Indexes:
- `{ workspace_id: 1, actor_id: 1 }`

#### `provenance` (append-only, never mutate)
```js
{
  _id: ObjectId,
  workspace_id: "ws-...",
  uri: "ctx://...",
  version: 7,
  actor_id: "...",
  op: "read" | "write" | "delete",
  created_at: ISODate,
  client_info: { source: "dashboard|cli|metisos|api", ip?: "..." }
}
```
Indexes:
- `{ workspace_id: 1, uri: 1, created_at: -1 }`
- `{ workspace_id: 1, actor_id: 1, created_at: -1 }`

#### `actors`
```js
{
  _id: ObjectId,
  workspace_id: "ws-...",
  actor_id: "uid-or-op-id",
  actor_type: "human" | "operator" | "agent",
  display_name: "...",
  description: "...",
  watch_pattern: "ctx://**",
  last_seen_at: ISODate,
}
```
Indexes:
- `{ workspace_id: 1, actor_id: 1 }` unique

#### `folder_metadata` (descriptions, ownership)
Mirror today's SQLite shape.

### What is NOT in Mongo

- **Tenant metadata** (`workspaces`, `members`, `apiKeys`, `invites`, `connectors`, `chat_messages`) stays in **Firestore**. This is the working pattern today, ported unchanged. Firestore is already the source of truth for membership; doesn't need to move.
- **Blob bodies** are in **GCS**, never in Mongo. Version documents store `blob_sha`; reads fetch from GCS by SHA.

---

## GCS bucket layout

Bucket: `contextvault-prod` (single bucket, multi-tenant via prefix).

```
gs://contextvault-prod/
  {workspace_id}/
    blobs/
      ab/cd/abcd1234...   ← SHA-256, sharded by first 2 hex
```

Operations:
- **Write:** `gcs.bucket.upload(stream, { destination: '{ws}/blobs/ab/cd/{sha}' })`. Content-MD5 header for integrity. Object is immutable once written (overwrites refused — content-addressed means same hash = same content).
- **Read:** `gcs.bucket.file(...).createReadStream()`. For large files (>10MB) stream the response through the daemon; for small files buffer.
- **Delete (per-tenant, GDPR):** `gsutil rm -r gs://contextvault-prod/{ws}/` — one command.

IAM:
- Daemon uses a GCP service account with `roles/storage.objectAdmin` scoped to the bucket.
- For v2 enterprise customers wanting BYOK / customer-managed IAM, GCS supports per-prefix Conditions and Customer-Managed Encryption Keys (CMEK).

Cost back-of-envelope:
- 1TB of artifact bodies = $20/month standard storage
- Network egress: GCS → daemon (same region/project) is free
- Operations: $0.05 per 10,000 reads/writes — negligible

---

## Embedding pipeline

### Provider abstraction

```ts
interface EmbedProvider {
  embed(texts: string[]): Promise<Float32Array[]>;  // 768-dim, L2-normalized
  dimensions: number;
  model_id: string;  // for cache-busting if model changes
}
```

Implementations:
- `NomicEmbedProvider` (default) — `@xenova/transformers` runs Nomic v1.5 locally. Asymmetric prompts: documents get `"search_document: <text>"`; queries get `"search_query: <text>"`. ~50ms per embed on CPU; faster batched. ONNX weights ~250MB, downloaded on first use.
- `OpenAIEmbedProvider` — `text-embedding-3-small` (1536-dim, truncated/projected to 768). API key from env.
- `GeminiEmbedProvider` — `embedding-001` (768-dim native). API key from env.

Env: `EMBED_BACKEND=nomic` (default) | `openai` | `gemini`.

### What gets embedded

**Not raw content.** Meridian's lesson: embedding whole bodies is noisy. Embed the **semantic summary**:

```
{name}\n{headline}\n{first_paragraph}
```

These three fields are already extracted on every write by `extract_metadata.ts`. Embedding cost is bounded by the summary size, not the file size.

For artifacts where headline/first_paragraph are empty (binary files, JSON, etc.), embed `name + doc_kind + dept` as a fallback. Files with no extractable semantic surface (PDFs that didn't parse, images) get `embedding = null` and are surfaced only via keyword / path search.

### Write path

Today's `flushqueue.ts` does (blob + version + edges + provenance + event) atomically in one SQLite transaction. The new shape:

```
write request
   │
   ▼
flushqueue
   │
   ├─→ embed(semantic_text)        ─ async, ~50ms
   │
   ▼
StorageProvider.commitWrite({
   workspace_id,
   blob_bytes, blob_sha,
   version_doc (with embedding),
   edges, provenance, event
})
   │
   ├─→ GCS: upload blob (idempotent by SHA)
   ├─→ Mongo: transaction across artifacts + versions + edges + provenance
   └─→ EventBus: emit change event (for SSE fan-out)
```

Mongo multi-document transactions provide the same atomicity SQLite gives today. The GCS write happens BEFORE the Mongo transaction commits — if Mongo fails, the orphaned GCS blob is harmless (content-addressed; next write with same content reuses it; periodic GC sweeps unreferenced blobs).

---

## Hybrid retrieval

The query side is the highest-leverage piece of the whole plan — what makes the semantic layer actually useful to agents.

### Algorithm (Reciprocal Rank Fusion)

```ts
async function hybridSearch(workspaceId, query, opts) {
  // Run BM25 and vector in parallel
  const [bm25Hits, vectorHits] = await Promise.all([
    atlasTextSearch(workspaceId, query, { limit: 50 }),
    atlasVectorSearch(workspaceId, await embed(query), { limit: 50 }),
  ]);

  // Rank-fuse with RRF (k=60 standard)
  const K = 60;
  const scores = new Map<uri, number>();
  bm25Hits.forEach((hit, rank) => {
    scores.set(hit.uri, (scores.get(hit.uri) ?? 0) + 1 / (K + rank + 1));
  });
  vectorHits.forEach((hit, rank) => {
    scores.set(hit.uri, (scores.get(hit.uri) ?? 0) + 1 / (K + rank + 1));
  });

  // Permission-filter, hydrate, return top-N
  const ranked = [...scores.entries()].sort(([,a],[,b]) => b - a);
  const allowed = ranked.filter(([uri]) => can(actor, uri, "read").allowed);
  return hydrate(allowed.slice(0, opts.limit));
}
```

### `/search` API

Today: `GET /search?q=...&dept=...&folder=...&doc_kind=...` (BM25 only).

After:
- `GET /search?q=...&mode=hybrid` (default) — RRF of BM25 + vector
- `GET /search?q=...&mode=keyword` — BM25 only (today's behavior, kept for compat)
- `GET /search?q=...&mode=vector` — pure vector (debug / explore)
- Existing `dept`/`folder`/`doc_kind` filters apply to all modes
- Response shape: unchanged (`{ uri, name, snippet, score, matched_in, doc_kind }`), with `score` now in [0, 1] from RRF normalization

### `cv_search` tool (agentpattern Operators)

No API change. The tool description stays "search the workspace for relevant artifacts." The underlying call now hits hybrid by default. The user-facing benefit: queries like "What's our position on data residency?" surface the right doc even when "data residency" doesn't appear literally in the headline.

---

## StorageProvider interface

```ts
interface StorageProvider {
  // ─── Artifacts ───────────────────────────────────────────────
  getArtifact(workspaceId: string, uri: string): Promise<Artifact | null>;
  listArtifacts(workspaceId: string, opts: ListOpts): Promise<Artifact[]>;
  commitWrite(workspaceId: string, write: WriteRequest): Promise<WriteResult>;
  softDelete(workspaceId: string, uri: string, by: string): Promise<void>;
  moveArtifact(workspaceId: string, fromUri: string, toUri: string): Promise<void>;

  // ─── Versions ────────────────────────────────────────────────
  getVersion(workspaceId: string, uri: string, version: number): Promise<Version>;
  listVersions(workspaceId: string, uri: string): Promise<Version[]>;

  // ─── Blobs ───────────────────────────────────────────────────
  getBlobStream(workspaceId: string, sha: string): Promise<ReadableStream>;
  blobExists(workspaceId: string, sha: string): Promise<boolean>;

  // ─── Edges ───────────────────────────────────────────────────
  getOutgoingEdges(workspaceId: string, sourceUri: string): Promise<Edge[]>;
  getIncomingEdges(workspaceId: string, targetUri: string): Promise<Edge[]>;
  listAllEdges(workspaceId: string, opts: PageOpts): Promise<Edge[]>;
  createEdge(workspaceId: string, edge: Edge): Promise<void>;
  deleteEdge(workspaceId: string, edgeId: string): Promise<void>;

  // ─── Permissions ─────────────────────────────────────────────
  can(workspaceId: string, actorId: string, uri: string, op: Op): Promise<{allowed: boolean, reason?: string}>;
  ensureGrant(workspaceId: string, actorId: string, pattern: string, ops: string): Promise<void>;
  listGrants(workspaceId: string, actorId?: string): Promise<Grant[]>;

  // ─── Actors ──────────────────────────────────────────────────
  getActor(workspaceId: string, actorId: string): Promise<Actor | null>;
  upsertActor(workspaceId: string, actor: Actor): Promise<void>;
  heartbeat(workspaceId: string, actorId: string): Promise<void>;

  // ─── Provenance (append-only) ────────────────────────────────
  recordProvenance(workspaceId: string, entry: ProvenanceEntry): Promise<void>;
  listProvenance(workspaceId: string, opts: ListOpts): Promise<ProvenanceEntry[]>;

  // ─── Search ──────────────────────────────────────────────────
  search(workspaceId: string, query: string, opts: SearchOpts): Promise<SearchHit[]>;

  // ─── Catalog (hierarchical) ──────────────────────────────────
  getCatalog(workspaceId: string): Promise<Catalog>;
  getDeptCatalog(workspaceId: string, dept: string): Promise<DeptCatalog>;
  getFolderCatalog(workspaceId: string, path: string): Promise<FolderCatalog>;

  // ─── Lifecycle ───────────────────────────────────────────────
  init(): Promise<void>;
  close(): Promise<void>;
  healthCheck(): Promise<{ok: boolean, details: object}>;
}
```

Note: **every method takes `workspaceId` as the first argument.** No exceptions. This is the structural enforcement of the multi-tenancy rule.

### Factory pattern (mirror today's auth/org factories)

```ts
// proto/src/storage/factory.ts
export function makeStorageProvider(): StorageProvider {
  const kind = process.env.STORAGE_PROVIDER ?? "sqlite";
  switch (kind) {
    case "sqlite": return new SqliteStorageProvider(...);
    case "mongo":  return new MongoStorageProvider(...);
    default: throw new Error(`unknown STORAGE_PROVIDER: ${kind}`);
  }
}
```

---

## Phasing

Seven phases. Phase 0 is a half-day spike. Phases 1–2 are refactor-only (no behavior change, safe to ship incrementally). Phases 3–5 build the cloud path in parallel to today's SQLite. Phase 6 is the cutover. Phase 7 is operational hardening.

Total estimate: **~4 weeks** of focused work for one engineer, assuming Atlas + GCS accounts get provisioned in Phase 0.

---

### Phase 0 — Atlas + GCS smoke (½ day)

**Goal:** Validate the cloud dependencies before writing any abstraction code.

PRs:
- **0.1** Provision Atlas M0 cluster (`contextvault-prod-staging`). Create database `contextvault_test`. Note connection string.
- **0.2** Provision GCS bucket `contextvault-prod-staging`. Create service account with `storage.objectAdmin`. Download key JSON.
- **0.3** `proto/scripts/cloud-smoke.ts` — connects to Atlas, inserts a doc, reads it back, deletes it. Uploads a blob to GCS, downloads it, deletes it. Creates a 768-dim Atlas Vector Search index, inserts a doc with an embedding, queries it, deletes it.

**Exit criteria:** smoke script exits 0 against staging cluster. If Atlas Vector Search is unavailable on M0 (verify), upgrade to M10 for the rest of the plan.

---

### Phase 1 — StorageProvider interface + SQLite refactor (1 week)

**Goal:** Extract today's SQLite + blob behavior behind the `StorageProvider` interface. No behavior change; daemon continues to use SQLite identically.

PRs:
- **1.1** Define `StorageProvider` interface in `proto/src/storage/types.ts`. Includes all method signatures above + helper types.
- **1.2** Implement `SqliteStorageProvider` in `proto/src/storage/sqlite/` — wraps today's `db.ts`, `blobstore.ts`, `permissions.ts`, `catalog.ts`, FTS5 search. Every public method takes `workspaceId` first.
- **1.3** Refactor `flushqueue.ts` to call `storage.commitWrite(...)` instead of raw SQLite. Atomicity preserved via the existing SQLite transaction inside the provider.
- **1.4** Refactor every route in `proto/src/routes/` to call StorageProvider methods. No SQL or fs calls outside the provider.
- **1.5** Factory + env wiring (`STORAGE_PROVIDER=sqlite` is the default).

**Exit criteria:** all existing tests pass. `tsc --noEmit` clean. Live smoke against current Helios Robotics demo workspace shows identical behavior. No SQL imports anywhere outside `proto/src/storage/sqlite/`.

**Risk:** Big refactor touching ~every route. Mitigate by going route-by-route in small PRs; keep daemon shippable at each step.

---

### Phase 2 — MongoStorageProvider scaffold + read-side parity (1 week)

**Goal:** Implement `MongoStorageProvider` against the schema above. Wire it in as a parallel implementation; not the default.

PRs:
- **2.1** `proto/src/storage/mongo/` scaffolding. Mongo driver setup, connection pooling, index creation on `init()`.
- **2.2** Implement reads: `getArtifact`, `listArtifacts`, `getVersion`, `getOutgoingEdges`, `listGrants`, `getCatalog`, etc.
- **2.3** Implement `getBlobStream` / `blobExists` against GCS (`@google-cloud/storage` package).
- **2.4** Implement permission check `can()` in Mongo — same logic as SQLite, ported to Mongo queries.
- **2.5** Multi-tenant safety helpers: result-boundary assertion (`assertWorkspaceMatch(doc, workspaceId)` wrapper around every Mongo find). Property-based tests confirming a query with workspace A's id never returns workspace B's docs even when both have similar URIs.

**Exit criteria:** can boot daemon with `STORAGE_PROVIDER=mongo` against staging Atlas + GCS. Read operations work end-to-end (no writes yet). Cross-tenant safety tests pass.

---

### Phase 3 — Mongo write path + atomicity (½ week)

**Goal:** Make `commitWrite`, `softDelete`, `moveArtifact`, `createEdge`, `recordProvenance`, `ensureGrant` work on Mongo.

PRs:
- **3.1** GCS blob upload — content-addressed, idempotent. Includes Content-MD5 integrity check.
- **3.2** Mongo multi-document transaction for (artifact + version + edges + provenance) in `commitWrite`.
- **3.3** Edge CRUD, grant projection (port today's `projectGrants` from `auth/apikey.ts`).
- **3.4** Heartbeat + actor upsert.
- **3.5** Soft delete + move (URI rewrite).

**Exit criteria:** can write artifacts to Mongo+GCS via the existing `POST /artifacts` route. Provenance recorded. Events fire correctly through the existing in-process event bus (SSE fan-out unchanged).

---

### Phase 4 — Embedding pipeline + Atlas Vector Search index (½ week)

**Goal:** Embed on write, build the vector index, expose vector-only search for testing.

PRs:
- **4.1** `EmbedProvider` interface + `NomicEmbedProvider` implementation. Cache the ONNX model in `~/.contextvault/embeddings/` on first download.
- **4.2** Hook embedding into `commitWrite` — async to the user response (write returns before embed completes; embedding fills in afterward via background queue) OR synchronous (~50ms cost per write). **Recommend synchronous for v1** — simpler, atomic, matches "no eventual consistency" principle. Background queue is a v2 optimization.
- **4.3** Atlas Vector Search index creation in `init()`. Pre-filter field: `workspace_id`.
- **4.4** Expose `mode=vector` on `/search` (debug-only flag for now). Allows verification that vector queries return sensible results before the hybrid mode lands.

**Exit criteria:** write an artifact, then `/search?q=...&mode=vector` returns it. Latency budget: <100ms per write for embedding; <200ms for `/search?mode=vector`.

---

### Phase 5 — Hybrid retrieval + RRF (½ week)

**Goal:** Ship hybrid as the default `/search` mode.

PRs:
- **5.1** Implement RRF fusion (k=60) in `search()` of `MongoStorageProvider`.
- **5.2** Make `mode=hybrid` the default; keep `mode=keyword` for compat.
- **5.3** Update `cv_search` tool description on the agentpattern side (subtle: lean into "search by meaning, not just keywords" — Operators benefit from knowing the tool got smarter).
- **5.4** Optionally: ship `mode=hybrid` for `SqliteStorageProvider` too (FTS5 + sqlite-vec). Defer if sqlite-vec setup is friction; self-host customers can opt-in later.

**Exit criteria:** demo query "what's our position on X?" surfaces the right docs even without literal keyword match. Hybrid latency <250ms p95 against staging.

---

### Phase 6 — Migration script + production cutover (1 week)

**Goal:** Move existing `metisos-prod` workspaces from local SQLite + blob store onto Mongo Atlas + GCS. Flip production.

PRs:
- **6.1** `proto/scripts/migrate-sqlite-to-mongo.ts`. Reads from a SQLite file + blob dir; writes to Mongo + GCS. Supports `--dry-run` (counts only, no writes), `--workspace ws-xxx` (one workspace at a time), `--verify` (re-read everything and diff).
- **6.2** Embedding backfill. Once metadata is in Mongo, batch-embed every existing version. Resumable.
- **6.3** Production cutover plan:
  1. Schedule maintenance window (e.g., Sunday 02:00 ET).
  2. Stop daemon writes (read-only mode flag).
  3. Final sync: rerun migration in incremental mode for any changes since the last full sync.
  4. Backfill embeddings.
  5. Flip `STORAGE_PROVIDER=mongo` in daemon env, restart.
  6. Smoke: list workspaces, read an artifact, write a test artifact, search hybrid.
  7. Watch SSE clients reconnect.
  8. Keep SQLite + blob dir on disk for 30 days as rollback insurance.
- **6.4** Rollback path: env flip back to `sqlite`, restart. Data written during the Mongo window is lost unless we add a reverse-sync (likely overkill; the window is short).

**Exit criteria:** all existing workspaces live on Atlas + GCS. Dashboard, CLI, and Operators (agentpattern) all work against the new backend. SQLite kept as a frozen snapshot for rollback insurance.

---

### Phase 7 — Operational hardening (½ week)

**Goal:** Make the cloud path operable without you needing to babysit.

PRs:
- **7.1** Health checks: `/health` returns Atlas + GCS connectivity status. Used by uptime monitor.
- **7.2** Metrics: structured logs with workspace_id + latency on every StorageProvider call. Optionally a Prometheus exporter.
- **7.3** Backup/restore runbook in `docs/SELFHOST.md` (Mongo: Atlas continuous backups, included; GCS: lifecycle rule for nearline storage after 90 days).
- **7.4** Alerting: PagerDuty or email on Atlas connection failures, GCS 5xx rate, embedding pipeline failures.
- **7.5** Cost dashboard: Atlas usage + GCS storage + GCS egress + Vertex Gemini (chat). Update monthly.

**Exit criteria:** runbook reviewed; alerts firing in test; cost projection for 12 months at current growth rate.

---

## v2 scope (explicitly out of v1)

Captured here so they don't accidentally bleed into the plan:

- **Per-region data residency.** EU customers demanding EU-only data → second Atlas cluster + GCS bucket in `europe-west1`, workspace metadata determines routing.
- **BYOK encryption.** Atlas paid tier feature; GCS CMEK. Enable when an enterprise customer asks.
- **Per-tenant cluster promotion.** Heavy customer → their own database, then own cluster. Code unchanged; config flip.
- **Cross-tenant blob dedup.** Today's SQLite path dedups across workspaces. We're giving that up at the multi-tenant boundary; if storage cost becomes meaningful, revisit a global blob-content-hash collection that maps SHA → list of (workspace, uri) refs.
- **GCloud VM cutover.** Run a second daemon on the VM, load-balanced. Trivial because daemon is stateless.
- **Daemon HA (active-active).** Two daemons, both Atlas-connected, behind GCP HTTPS LB.
- **Async embedding queue.** Background-job pipeline for embedding so writes don't pay the 50ms latency. Synchronous is simpler for v1.
- **Sharding.** Atlas auto-shards on `workspace_id`. Enable when one cluster fills up.
- **FUSE for cloud workspaces.** A local FUSE-gateway daemon that mounts a cloud workspace by proxying through HTTP. Separate product surface; not in this plan.
- **Read replicas for analytics.** Atlas managed; flip on when an analytics query starts impacting prod p95.
- **sqlite-vec for self-host semantic search.** Optional Phase 5 extra; defer if friction.

---

## Open questions (need your input before kickoff)

1. **Atlas tier.** Start on M0 (free) for Phase 0 spike, upgrade to M10 (~$60/mo) for Phase 2+ if Vector Search isn't on M0? Or skip ahead to M10 immediately?
2. **GCS region.** `us-central1` (cheapest, closest to most users)? `us-east1` (closer to AWS-hosted enterprise customers)? Same region as the eventual GCloud VM matters for free egress.
3. **GCP project.** New dedicated project `contextvault-prod`, or share with an existing project (e.g., `metisos-prod` Firebase project's GCP twin)?
4. **Migration window timing.** Phase 6 cutover needs ~30 min of read-only mode. Acceptable Sunday-night window, or do we engineer zero-downtime (dual-write briefly)?
5. **Embedding backend default.** Confirm Nomic v1.5 local (offline, free, +250MB install) vs OpenAI `text-embedding-3-small` (network call per write, ~$0.02/1M tokens, smaller install)?
6. **Self-host semantic layer in v1?** Ship sqlite-vec hybrid for self-host alongside Mongo hybrid for cloud (Phase 5.4), or defer self-host semantic to a later release?

---

## Success criteria for the whole plan

- Cloud users at `contextvault.metisos.co` write and read against Atlas + GCS, with multi-tenant isolation verified by automated tests.
- Hybrid search returns demonstrably better results than today's BM25 on representative "what is our position on X?" queries.
- Self-host (`cv daemon start`, `docker compose up`) continues to work unchanged with SQLite + local blobs.
- Daemon binary supports both backends via env flag; no fork in the codebase.
- One enterprise-shaped sales conversation can be answered with: "Yes, your data is isolated per-tenant in MongoDB Atlas (SOC 2 / HIPAA), files are in GCS (SOC 2 / HIPAA), we can delete your tenant with one command, and we can sign your data-processing addendum."

---

## Inventory of files touched

New:
- `proto/src/storage/types.ts`
- `proto/src/storage/factory.ts`
- `proto/src/storage/sqlite/` (refactor of today's db/blobstore/permissions/catalog/search)
- `proto/src/storage/mongo/` (new)
- `proto/src/storage/gcs.ts` (blob ops)
- `proto/src/embed/types.ts`
- `proto/src/embed/nomic.ts`
- `proto/src/embed/openai.ts`
- `proto/src/embed/factory.ts`
- `proto/scripts/cloud-smoke.ts`
- `proto/scripts/migrate-sqlite-to-mongo.ts`
- `proto/scripts/backfill-embeddings.ts`
- `docs/RUNBOOK_cloud_ops.md`

Modified:
- Every file in `proto/src/routes/` — calls StorageProvider, not raw SQLite
- `proto/src/flushqueue.ts` — calls StorageProvider.commitWrite
- `proto/src/server.ts` — wires factory, initializes provider
- `proto/src/index.ts` — env validation for cloud vars
- `proto/package.json` — `mongodb`, `@google-cloud/storage`, `@xenova/transformers`
- `Dockerfile` — bundle ONNX runtime for Nomic
- `docker-compose.yml` — env vars for cloud config
- `docs/SELFHOST.md` — section on self-host vs cloud
- `.env.example` — new vars: `MONGO_URI`, `MONGO_DB`, `GCS_BUCKET`, `GCS_KEY_FILE`, `EMBED_BACKEND`, `STORAGE_PROVIDER`

Retired (after Phase 6 cutover, with a 30-day grace period):
- `proto/src/db.ts` — moves into `storage/sqlite/db.ts`
- `proto/src/blobstore.ts` — moves into `storage/sqlite/blobstore.ts`
- `proto/src/permissions.ts` — moves into `storage/sqlite/permissions.ts`
- (the old paths can stay as re-exports for one release, then deleted)

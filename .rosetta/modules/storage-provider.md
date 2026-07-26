# Module: storage-provider

The dual-backend storage abstraction that lets one Context Vault daemon binary serve both self-host (SQLite + local blobs) and multi-tenant cloud (Mongo Atlas + filesystem blobs, GCS-ready). Shipped 2026-05-18.

Load this module when working anywhere in `proto/src/storage/`, `proto/src/embed/`, when refactoring routes to use `req.storage`, or when asked "how do I add a new method that needs to work in both backends."

## Files

```
proto/src/storage/
├── types.ts                 # StorageProvider interface + all the data shapes
├── factory.ts               # makeStorageProvider(events) — env-driven impl selection
├── catalog_builder.ts       # backend-agnostic catalog aggregator (consumed by Mongo provider)
├── sqlite/
│   └── provider.ts          # wraps proto/src/db.ts + blobstore.ts + permissions.ts + catalog.ts
└── mongo/
    ├── provider.ts          # MongoDB + per-workspace partition + multi-doc transactions
    ├── safety.ts            # ensureWorkspace, ensureWorkspaceAll — result-boundary assertion
    ├── blob_backend.ts      # BlobBackend interface + FilesystemBlobBackend (GCS later)
    └── hybrid.ts            # RRF (k=60) fusion of $text BM25 + in-process cosine

proto/src/embed/
├── types.ts                 # EmbedProvider interface + cosine() + l2Normalize()
├── nomic.ts                 # Nomic v1.5 via @xenova/transformers, asymmetric prompts
└── factory.ts               # makeEmbedProvider() — EMBED_BACKEND switch

proto/src/middleware/storage.ts   # attaches req.storage + req.storageKind to every request
```

## Env vars

| Var | Default | Purpose |
|---|---|---|
| `STORAGE_PROVIDER` | `sqlite` | `sqlite` (self-host) or `mongo` (cloud) |
| `MONGODB_URI` | — | Atlas connection string; URL-encode passwords containing `@`/`/` |
| `MONGODB_DB` | `contextvault_db` | Database name on the cluster |
| `RCOM_ROOT` | `~/.contextvault` | SQLite + blob filesystem root (sqlite mode) |
| `RCOM_BLOB_ROOT` | `${RCOM_ROOT}/blobs` | Filesystem blob root (mongo mode) |
| `EMBED_BACKEND` | `nomic` | `nomic` (local ONNX) or `noop` (tests) |
| `XENOVA_CACHE_DIR` | `~/.cache/transformers` | Nomic ONNX weights cache |

## The interface contract

Every public method of `StorageProvider` (proto/src/storage/types.ts) takes `workspaceId` as its first argument. There are no escape hatches. This is the multi-tenant safeguard — the compiler refuses cross-tenant queries.

Three search modes: `keyword`, `vector`, `hybrid`. **Both providers implement all three** (SQLite since schema V8 / daemon 0.3.0, 2026-07-26). SQLite: async post-commit embedding (`sqlite/semantic.ts` EmbedQueue → `versions.embedding` Float32 BLOB), in-process cosine + RRF via the shared `storage/rrf.ts`, auto-backfill on daemon boot. The provider degrades vector/hybrid→keyword internally when no embed backend is configured; the route consults `supportsVector()` (duck-typed) so the response's `mode` reports what actually ran. `EMBED_BACKEND=test` gives deterministic hash vectors for CI (no model download).

## Adding a new method

1. Add the signature to `StorageProvider` in `proto/src/storage/types.ts`. `workspaceId: string` first.
2. Implement in `proto/src/storage/sqlite/provider.ts` — usually delegates to existing SQL.
3. Implement in `proto/src/storage/mongo/provider.ts` — workspace_id in every filter; pass results through `ensureWorkspace` or `ensureWorkspaceAll` on the way out.
4. Add a test to `proto/scripts/mongo-e2e-smoke.ts` if the operation is observable.
5. `npx tsc --noEmit && npx tsx scripts/mongo-e2e-smoke.ts` — both must stay green.

## Mongo collections + indexes

Created lazily in `MongoStorageProvider.init()`. Every compound index leads with `workspace_id`. See `proto/src/storage/mongo/provider.ts` lines ~180-260 for the full list. Notable:

- `versions.fts_index` — Mongo `$text` BM25 with weights matching SQLite FTS5 (name=4, headline=3, first_paragraph=2, text_extract=1)
- `idempotency_keys` — TTL index (`expireAfterSeconds: 86400`) so the SQLite-mode sweeper is unnecessary in Mongo mode
- No vector index. Embeddings are stored as `number[]` arrays; cosine runs in Node (see hybrid.ts).

## Multi-tenant safety (non-negotiable rules)

1. Every doc in every Mongo collection has a top-level `workspace_id` string field.
2. Every compound index leads with `workspace_id`.
3. Every query has `workspace_id` in its filter.
4. Every result document is asserted against the requested workspace via `ensureWorkspace(workspaceId, doc, context)`. Throws `CrossTenantViolation` on mismatch. NEVER catch and swallow this — it indicates a code bug worth a sev-1.
5. `assertWorkspaceUri(workspaceId, uri)` on every URI argument that arrives at a provider method.

## Tests

| Script | Coverage |
|---|---|
| `proto/scripts/cloud-smoke.ts` | Phase 0: Atlas connectivity, CRUD, search-index attempt |
| `proto/scripts/mongo-e2e-smoke.ts` | StorageProvider end-to-end against live Atlas — 18/18 |
| `proto/scripts/daemon-mongo-smoke.ts` | Daemon HTTP layer against Mongo — 17/17 |
| `proto/scripts/daemon-sqlite-smoke.ts` | Same shape against SQLite — 9/9 (regression check) |

All use `AUTH_PROVIDER=test` + `ORG_PROVIDER=test` to bypass Firebase. These providers are gated by env value, not by NODE_ENV — they refuse to ship in production by convention.

## Migration

`proto/scripts/migrate-sqlite-to-mongo.ts` is idempotent, supports `--dry-run`, `--workspace <id>`, `--verify`. Reads SQLite read-only, fans rows into Mongo collections with `workspace_id` stamped on every doc, seeds counters from max observed prov_id/grant_id. Run `backfill-embeddings.ts` afterward to populate the semantic layer.

Production cutover steps (when ready): see `docs/RUNBOOK_cloud_ops.md` section "Migrating an existing SQLite + blob deployment".

## Non-obvious things future-you will care about

- **In-process cosine, not Atlas Vector Search.** Quota hit on shared Meridian cluster. Linear scan is sub-100ms for ~100k vectors. Swap to hnswlib-node or Qdrant when scale demands — single-class replacement behind `runVector()` in `hybrid.ts`.
- **The `Counter` collection mints sequential IDs.** Mongo lacks `AUTOINCREMENT`. Used for `provenance.prov_id`, `grants.grant_id`, `agent_invocations.invocation_id`. Keyed `{workspace_id}:{name}`.
- **Multi-doc transactions require a replica set.** Atlas is always one. If you point at a standalone Mongo, the write path falls back to non-transactional (best-effort) — this is the only behavior difference between standalone and replica-set Mongo.
- **Default `text_extract` for `text/*` content.** Both providers default `text_extract` to the raw UTF-8 content when `contentType.startsWith("text/")` and no override is supplied. Without this, Mongo `$text` would only index headline + first_paragraph, missing body content. Caught during smoke debugging — leave the default in place.
- **The SqliteStorageProvider's actor methods IGNORE workspaceId.** Actors are global in the SQLite schema (no `workspace_id` column on `actors`). They take the arg for interface uniformity but don't filter on it. Mongo mode actors ARE workspace-scoped. Known asymmetry — refactoring SQLite would need a V7 migration.
- **GCS blob write before Mongo transaction.** Content-addressed, so an orphan from a failed Mongo commit is harmless. Future GC sweeps unreferenced blobs.
- **FUSE + peer sync are SQLite-only.** The Mongo daemon prints a friendly disabled message in `index.ts` when those env vars are set but `storageKind === "mongo"`.

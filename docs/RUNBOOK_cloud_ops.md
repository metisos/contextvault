# Runbook — Cloud (MongoDB Atlas + Filesystem Blobs) Operations

**Status:** Living document; created 2026-05-18 alongside the StorageProvider + semantic layer ship.

Operational reference for the Mongo-backed cloud deployment. The SQLite self-host path (`STORAGE_PROVIDER=sqlite`) is unchanged and still documented in `SELFHOST.md`.

---

## Environment

The daemon picks its storage backend from `STORAGE_PROVIDER`:

| Var | Default | Purpose |
|---|---|---|
| `STORAGE_PROVIDER` | `sqlite` | `sqlite` (today's self-host) or `mongo` (this runbook) |
| `MONGODB_URI` | — | Atlas connection string (URL-encode the password if it contains `@`/`/`) |
| `MONGODB_DB` | `contextvault_db` | Database name on the cluster |
| `RCOM_BLOB_ROOT` | `~/.contextvault/blobs` | Local directory for blob bodies (FilesystemBlobBackend) |
| `EMBED_BACKEND` | `nomic` | `nomic` (local ONNX) or `noop` (no embeddings, for tests) |
| `XENOVA_CACHE_DIR` | `~/.cache/transformers` | Where the Nomic ONNX weights are cached on first download |

Today, the Atlas cluster shared with Meridian (`cluster0.ba8ihxq.mongodb.net`) is the active target. Credentials live in `proto/.env.local`. Database `contextvault_db` is isolated from Meridian's `meridian_db` on the same cluster.

---

## Boot-time behavior

`makeStorageProvider()` runs at daemon start:

1. Reads `STORAGE_PROVIDER`. If `mongo`:
2. Opens MongoClient against `MONGODB_URI` and runs `client.connect()`.
3. Hands the `Db` handle to `MongoStorageProvider`.
4. `provider.init()`:
   - Initializes the FilesystemBlobBackend root (`mkdir -p`).
   - Creates all indexes (compound, leading with `workspace_id`; text index for BM25). Index creation is idempotent — re-running is safe.
5. Returns the provider; routes use it through the StorageProvider interface.

If any of these fail, the daemon exits with a stack trace. Most common failures:
- `MONGODB_URI` unset → "MONGODB_URI is required when STORAGE_PROVIDER=mongo"
- Bad password encoding → "Authentication failed"
- Network/firewall → "MongoServerSelectionError"

---

## Health checks

`provider.healthCheck()` returns:

```json
{
  "ok": true,
  "deps": {
    "mongo": { "ok": true, "latency_ms": 13 },
    "blobs": { "ok": true, "latency_ms": 1 }
  }
}
```

Wire this into the daemon's `/health` route. Uptime monitor should treat `ok: false` as page-worthy.

---

## Multi-tenant safety

The Mongo path enforces tenant isolation in two layers:

1. **At the interface boundary.** Every `StorageProvider` method takes `workspaceId` as the first arg. There is no method that doesn't take it.
2. **At the result boundary.** Every document returned from Mongo is passed through `ensureWorkspace(workspaceId, doc, context)` (see `proto/src/storage/mongo/safety.ts`). If `doc.workspace_id !== workspaceId`, it throws `CrossTenantViolation` BEFORE the data reaches the caller.

If `CrossTenantViolation` ever fires in production: this is a sev-1. The exception payload includes the expected workspace, the actual workspace, and the call site. Capture, audit, and never silently catch.

---

## Backup

**MongoDB Atlas:** Continuous backups included on M10 and above. M0 free tier does NOT include backups — for production we need M10 or scheduled `mongodump` to GCS.

Manual snapshot of one tenant:
```bash
mongodump --uri="$MONGODB_URI" --db=contextvault_db \
  --query='{"workspace_id":"ws-xxx"}' \
  --out=/backups/ws-xxx-$(date +%F)
```

**Blobs (filesystem):** rsync to remote storage on a cron. Per-tenant `gsutil rsync` if/when we move to GCS.

---

## Per-tenant delete (GDPR)

```bash
mongosh "$MONGODB_URI" --eval '
for (const c of ["artifacts", "versions", "edges", "grants", "actors", "provenance", "folder_metadata", "idempotency_keys", "agent_invocations"]) {
  db.contextvault_db[c].deleteMany({ workspace_id: "ws-xxx" });
}
'
rm -rf "$RCOM_BLOB_ROOT/ws-xxx/"
```

(One mongosh command + one `rm`. Per-tenant blob prefix on disk + workspace_id partition in Mongo makes this clean.)

---

## Vector index quota (the Atlas Vector Search blocker)

The shared Meridian cluster has its FTS-index quota exhausted (M0 / M2 tiers cap at ~3 search indexes per cluster). This is **why we don't use Atlas Vector Search** in v1.

Workaround in place: vector queries are done **in-process** in Node — `provider.search()` → `hybrid.ts` → cosine over Mongo-stored arrays. Fast enough for workspaces under ~100k artifacts.

When to revisit:
- A workspace approaches 100k artifacts → swap `hybrid.ts` cosine loop for **hnswlib-node** (still in-process, ~100x faster).
- Multiple workspaces approach 100k → spin up a **Qdrant** sidecar; switch `runVector()` to query it instead of looping in-process.
- Upgrade Atlas to M10+ on a separate cluster → switch to `$vectorSearch` natively.

The hybrid retrieval interface stays the same in all three cases — only the vector backend implementation changes.

---

## Cost projection (back-of-envelope)

Today on shared M0:
- **Mongo Atlas:** $0/mo (M0 free tier, shared with Meridian)
- **Blobs:** disk on this machine — within existing infra cost
- **Embeddings:** $0 (Nomic v1.5 runs locally on CPU)

If we move to a dedicated cluster:
- **M10:** ~$60/mo, includes backups + better quotas
- **GCS (if we move blobs):** $0.02/GB/month — 100GB = $2/month
- **Network:** intra-region free; egress to internet ~$0.12/GB

---

## Migrating an existing SQLite + blob deployment

The procedure for taking a self-host CV instance into the cloud:

```bash
# 0. Stop the daemon (or set it read-only)
pm2 stop contextvault-daemon

# 1. Dry-run to see what will move
npx tsx scripts/migrate-sqlite-to-mongo.ts \
  --sqlite ~/.contextvault/ctx.sqlite \
  --blob-root ~/.contextvault/blobs \
  --dry-run

# 2. Migrate (idempotent; safe to re-run)
npx tsx scripts/migrate-sqlite-to-mongo.ts \
  --sqlite ~/.contextvault/ctx.sqlite \
  --blob-root ~/.contextvault/blobs \
  --verify

# 3. Backfill embeddings (takes a while; resumable)
npx tsx scripts/backfill-embeddings.ts

# 4. Flip STORAGE_PROVIDER=mongo in the daemon env
echo "STORAGE_PROVIDER=mongo" >> ~/.contextvault/.env
pm2 restart contextvault-daemon

# 5. Smoke
curl -s http://localhost:7777/health | jq

# 6. Keep the SQLite + blob dir for 30 days as rollback insurance.
```

Rollback: set `STORAGE_PROVIDER=sqlite` and `pm2 restart`. Writes that landed during the Mongo window are lost (no reverse-sync — the window should be minutes).

---

## Smoke tests

```bash
# Atlas connectivity + CRUD + (attempts) vector index creation
npx tsx scripts/cloud-smoke.ts

# Full StorageProvider lifecycle against live Atlas (no daemon required)
npx tsx scripts/mongo-e2e-smoke.ts

# Cleanup test data
mongosh "$MONGODB_URI" --eval '
  db.contextvault_db.artifacts.deleteMany({workspace_id: {$regex: "^ws-smoke"}});
  db.contextvault_db.versions.deleteMany({workspace_id: {$regex: "^ws-smoke"}});
'
```

The e2e smoke is the authoritative "is the Mongo path healthy" test. 18 checks covering every layer (init, health, actor, grants, write, read, edges, provenance, embedding backfill, keyword/vector/hybrid search, cross-tenant isolation, soft-delete).

---

## What's NOT operational yet

Things in the plan that the v1 ship doesn't address:

- **Routes don't yet call the StorageProvider.** Phase 1.3/1.4 (route refactor) is deferred. The existing routes continue to use raw SQLite. The cloud path can be exercised via the StorageProvider directly (smoke + future Mongo-backed routes), but the daemon's HTTP surface is still SQLite-bound until route refactoring lands.
- **Mongo-native catalog.** `getWorkspaceCatalog`/`getDeptCatalog`/`getFolderCatalog` throw "not implemented" on the Mongo provider. Catalog endpoints in routes/catalog.ts keep working against SQLite. Mongo catalog is a follow-up.
- **GCS blob backend.** The `BlobBackend` interface exists; only `FilesystemBlobBackend` is shipped. GCS implementation = one new class.
- **Change Streams → SSE fan-out for multi-instance HA.** Today the in-process EventBus is single-instance. When we run a second daemon for HA, we need to consume Mongo Change Streams to fan events across instances.
- **Per-region clusters / BYOK / sharding.** Future enterprise-tier work.

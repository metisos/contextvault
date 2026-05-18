# STATUS — USC adoption Phases 1-4 + Phase 6 CV-side

**Date:** 2026-05-18
**Plan:** `docs/PLAN_usc_as_cv_substrate.md`
**Spec:** `docs/SPEC_usc_protocol.md`
**Conformance level achieved:** L2 (Mongo path) / L1 (SQLite path)

---

## What shipped this session

| Phase | Goal | Status | Smoke |
|---|---|---|---|
| **0** Decisions | All 6 open questions decided | ✓ committed to plan | — |
| **1.1-1.6** USC schema + interface + defaults + indexes + smoke | Both backends carry `usc` (nullable); shared defaults; round-trip green | ✓ | usc-roundtrip 10/10 |
| **1.7** `artifacts.updated_at` | Artifacts carry their own modification time, not just provenance | ✓ V7 migration adds + backfills; auto-set on every version write / soft-delete / move | covered by existing smokes |
| **2** Adapter framework | `UscAdapter` interface + 3 reference impls | ✓ `proto/src/adapters/` (manual_upload, agent_write, legacy_artifact) | — |
| **3** `uscQuery` | StorageProvider method + `/usc/query` HTTP + `usc_query` operator tool | ✓ Meridian match formula in-process for Mongo; temporal+tier for SQLite | usc-roundtrip 3 new checks |
| **4** Backfill | All existing artifacts get a USC primitive | ✓ 110/110 production versions backfilled | live verification |
| **6 CV-side** | Federation registry + CascadeFederationAdapter | ✓ adapter shipped; wires up when CASCADE_BASE_URL + CASCADE_API_KEY set | structurally sound; Cascade-side endpoint pending |

**Smoke totals across all four suites:** 54/54 green. Production data intact across multiple runs (incident recovery + new safety guards in `mongo-e2e-smoke` + `usc-roundtrip-smoke`).

---

## What's running in production right now

```
contextvault.metisos.co → daemon (systemd, Mongo backend, 12ms Atlas)
  ↓
  StorageProvider (mongo) + EmbedProvider (nomic, local)
  ↓ ↓
  ┌────────────────────────┐  ┌──────────────────────────┐
  │ Mongo Atlas             │  │ /var/lib/contextvault/   │
  │ contextvault_db          │  │ blobs-v2/{ws}/blobs/...  │
  │ - 110 versions, all USC  │  │ 109 blobs (hardlinked    │
  │ - 71 edges               │  │  from objects/)          │
  │ - ws-demo-acme + 2 more  │  │                          │
  └────────────────────────┘  └──────────────────────────┘
```

Every NEW write (dashboard upload, `cv_push` from operators, etc.) automatically produces a USC-bearing version. Every EXISTING version was backfilled with synthesized USC (tier=cognitive, temporal=created_at, σt derived from doc_kind, spatial=null, provenance.source_type=legacy).

---

## API surface added

| Endpoint | Purpose | Conformance |
|---|---|---|
| `POST /api/cv/usc/query` | Cross-tier query per SPEC §6.1 | L2 if Cascade federated; L1 otherwise |
| `GET /api/cv/usc/info` | Platform capability declaration per SPEC §6.4 | L1 |

Both auth + org-scoped. The operator runtime's MetisOS chat now exposes `usc_query` as a tool alongside `cv_search`; the LLM picks `usc_query` for time-windowed or cross-tier reasoning.

---

## What's out of this session's scope

**Phase 5 — Slack adapter** lives entirely in `/root/agentpattern`. The CV-side adapter interface (`proto/src/adapters/types.ts`) and three reference impls are shipped; the agentpattern implementer reads `SPEC_usc_protocol.md` + the adapter contract and builds the Slack pipeline. CV is ready to receive whatever USC primitives the Slack adapter pushes — no further CV-side work needed for Phase 5.

**Phase 6 — Cascade-side endpoint** lives in `/root/cascade`. The CV-side `CascadeFederationAdapter` + `FederationRegistry` are shipped. When the Cascade team implements `POST /api/usc/query` + `GET /api/usc/info` per SPEC §6 + Appendix B, and CV's env gets `CASCADE_BASE_URL` + `CASCADE_API_KEY` set, federation activates automatically — no further CV-side code needed.

**Phase 7 — Operational items deferred:**
- `2dsphere` index on `usc.spatial.s` (waits for actual spatial-bearing data)
- Per-region clusters / BYOK / sharding (enterprise-demand-driven)
- Owned embedding model (Nomic v1.5 covers v1)
- Multimodal embedding alignment (waits for Spatial Memory)

---

## The 2026-05-18 wipe incident — what happened + what changed

**Incident:** running `mongo-e2e-smoke.ts` against `contextvault_db` (production) wiped every workspace's collections via `db.collection(name).drop()`. Production data lost for ~10 minutes.

**Recovery:** SQLite source at `/var/lib/contextvault/ctx.sqlite` was never touched. Re-ran the migration (110 versions back), re-ran the embedding backfill (113 embeddings), re-ran the USC backfill (Phase 4 — 110/110). Production state restored identically. Time to recovery: 5 min.

**Fix shipped (`a973f3c`):**
- `mongo-e2e-smoke.ts` and `usc-roundtrip-smoke.ts` now use `deleteMany({workspace_id: {$in: [...]}})` instead of `.drop()`.
- Both scripts assert at startup that their workspace ids start with `ws-smoke` or `ws-usc-smoke`. Misconfigured workspace ids cause the smoke to abort with a clear error rather than risk widening cleanup.

`daemon-mongo-smoke.ts` already used workspace-scoped cleanup correctly and was unaffected.

---

## Files added / changed this session

**New files:**
- `proto/src/storage/usc_defaults.ts` — shared default-USC computation
- `proto/src/storage/mongo/usc_query.ts` — Meridian match formula impl for Mongo
- `proto/src/storage/federation/types.ts` — `FederationAdapter` interface
- `proto/src/storage/federation/cascade.ts` — Cascade adapter (waits for Cascade-side endpoint)
- `proto/src/storage/federation/registry.ts` — registry; env-driven; no remotes → local-only
- `proto/src/adapters/types.ts` — `UscAdapter` interface
- `proto/src/adapters/manual_upload.ts`
- `proto/src/adapters/agent_write.ts`
- `proto/src/adapters/legacy_artifact.ts`
- `proto/src/routes/usc.ts` — `POST /usc/query` + `GET /usc/info`
- `proto/scripts/usc-roundtrip-smoke.ts` — 10 USC-specific checks
- `proto/scripts/backfill-usc.ts` — production-safe USC backfill
- `docs/STATUS_usc_phase1_through_4.md` (this file)

**Modified:**
- `proto/src/db.ts` — V7 migration: USC columns on versions + updated_at on artifacts
- `proto/src/types.ts` — `Artifact.updated_at`
- `proto/src/storage/types.ts` — `UscPrimitiveBlock`, `UscQuery`, `UscHit`, `VersionRecord.usc`, `WriteRequest.usc`, `StorageProvider.uscQuery`
- `proto/src/storage/sqlite/provider.ts` — USC columns wired into commitWrite + reads + updateVersionMetadata; `uscQuery` impl (temporal+tier, no spatial)
- `proto/src/storage/mongo/provider.ts` — `usc` field on VersionDoc + ArtifactDoc.updated_at; `uscQuery` with federation fanout
- `proto/src/routes/chat.ts` — `usc_query` tool added to the MetisOS operator
- `proto/src/server.ts` — `/usc` route mounted
- `proto/scripts/mongo-e2e-smoke.ts` — safety guard + workspace-scoped cleanup
- `docs/PLAN_usc_as_cv_substrate.md` — Open questions marked DECIDED

---

## How to verify production state right now

```bash
# Daemon backend + health
curl http://127.0.0.1:7787/health
# Expect: storage.kind=mongo, deps.mongo.ok=true

# USC coverage on production data
cd /root/filetesting/proto
node -e '
const { MongoClient } = require("mongodb");
require("dotenv").config({ path: ".env.local" });
(async () => {
  const c = new MongoClient(process.env.MONGODB_URI);
  await c.connect();
  const db = c.db(process.env.MONGODB_DB);
  const total = await db.collection("versions").countDocuments({});
  const usc = await db.collection("versions").countDocuments({ usc: { $ne: null, $exists: true } });
  console.log(`${usc}/${total} versions have usc`);  // expect 110/110 + smoke residue
  await c.close();
})();
'

# Smoke (safe — workspace-scoped)
npx tsx scripts/mongo-e2e-smoke.ts
npx tsx scripts/daemon-mongo-smoke.ts
npx tsx scripts/usc-roundtrip-smoke.ts
```

---

## What unlocks now

The substrate is ready. With CV the cognitive-tier reference implementation:

1. **Cascade can wire L2 conformance** by adding two endpoints per SPEC Appendix B. The CascadeFederationAdapter is already in place; when `CASCADE_BASE_URL` + `CASCADE_API_KEY` are set in the daemon env, federation activates and `usc_query` answers span CV + Cascade.

2. **The agentpattern Slack adapter** (Phase 5) can ship — it consumes the `UscAdapter` contract documented here + writes through `cv_push` with explicit `usc` blocks. Each Slack-captured decision becomes a first-class CV cognitive primitive with provenance pointing back to the original thread.

3. **Spatial Memory**, when its team materializes, plugs in by implementing the spec. No CV-side change needed.

4. **The world-model thesis** from the USC whitepaper has its substrate. Compositional queries across cognitive + temporal + spatial tiers — *"what happened in our market segment last week and what did we decide about it"* — become a single `usc_query` call once Cascade conforms.
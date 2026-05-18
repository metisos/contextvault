# Plan — USC as Context Vault's substrate

**Status:** Draft, awaiting sign-off
**Owner:** Christian
**Date:** 2026-05-18
**Predecessors:**
- `docs/PLAN_storage_provider_and_semantic_layer.md` (StorageProvider abstraction; shipped)
- `docs/DISCUSS_cv_as_signal_corpus.md` (capture-policy direction; needs revision after this plan lands)
- `/root/meridian/docs/usc_whitepaper.md` (the world-model thesis — MUST read before reviewing this plan)
- `/root/cascade/docs/ARCHITECTURE.md` + `/root/cascade/algorithm.py` (Cascade's actual shape — grounds the Phase 6 federation spec)
**Companion doc:** `docs/SPEC_usc_protocol.md` (the authoritative protocol every aligned platform implements; CV is the reference impl)
**Implements:** USC as the primary primitive of every Context Vault artifact. Makes CV the cognitive tier of the MetisOS world model and the reference implementation of the USC protocol.

---

## Why this plan exists

The USC whitepaper commits MetisOS to a world model built on three memory tiers (cognitive, temporal, spatial) addressable through ONE substrate. For that thesis to hold operationally, the cognitive tier — Context Vault — must speak USC natively. Without it, cross-tier joins ("what was decided in this room about this event") collapse into federated queries across heterogeneous schemas, and the world-model promise becomes marketing.

This plan converts every CV artifact from "metadata + content + embedding" to a full USC primitive `⟨s, t, σs, σt, π, τ, e⟩`, in a way that:

1. **Preserves every existing capability.** Hybrid search, multi-tenant safety, dual backend (SQLite + Mongo), all of today's HTTP APIs continue to work.
2. **Adds cross-tier query as a native operation.** A single search can match cognitive artifacts (CV decisions), temporal events (Cascade), and eventually spatial regions (Spatial Memory) through the same formula.
3. **Standardizes the ingest pipeline.** Every source (Slack, Gmail, Splunk, drones, sensors, agent logs) gets a uniform adapter contract — "emit a USC primitive." Pipelines become polymorphic over modality.
4. **Doesn't break for null spatial data.** Most cognitive artifacts have no load-bearing spatial coordinate. USC's uncertainty bands handle this gracefully (`σs = ∞` or inherited from workspace frame).

---

## Settled design decisions

From the in-conversation exploration (2026-05-18):

1. **Option C: USC primitive as the substrate; `ctx://` URIs live inside as the semantic identifier.** Not Option A (overlay metadata) or Option B (drop URIs entirely). Backwards compatible AND world-model native.
2. **Every artifact becomes a USC primitive.** Personal, organizational, agent-specific — same shape. The distinction lives in the `tier` field (`cognitive/personal`, `cognitive/org`, `cognitive/agent` — or just `cognitive` with finer-grained taxonomy via URI segments, see Open Q #5).
3. **Pipeline pattern is Meridian's, generalized.** `source → adapter → embedder → storage → index → reasoning`. Every CV source gets one adapter that normalizes to USC primitives. The rest is polymorphic.
4. **Cross-tier match formula is Meridian's, unchanged.** `C(p, Q) = exp(-ds²/(2(σs²+rs²))) · exp(-dt²/(2(σt²+rt²)))`. Battle-tested; no reason to redesign.
5. **`workspace_id` stays the primary multi-tenant partition.** USC layers ON TOP — every USC primitive belongs to a workspace; cross-tier joins respect workspace boundaries by default.
6. **Schema changes are additive + nullable.** USC fields are added to the existing `versions` collection (Mongo) and `versions` table (SQLite) as nullable columns. Existing artifacts work unchanged until they're backfilled.
7. **No breaking changes to public HTTP APIs.** `cv_search`, `cv_push`, all routes continue accepting today's shapes. USC fields are populated by adapters and surfaced via new optional query parameters (e.g. `/search?spatial=...&temporal=...`).
8. **Embedding stays Nomic v1.5 (768d) for text; multimodal upgrade is deferred to Spatial Memory landing.** Per whitepaper §8.1, embedding alignment across tiers is a known risk — we'll deal with it when there's actual cross-modal content to align.

---

## Architecture: CV as the cognitive tier of the world model

```
   ┌──────────────────────────────────────────────────────────────────┐
   │                       MetisOS World Model                        │
   │                                                                  │
   │     all three tiers addressable via USC primitives               │
   │     ┌──────────────────────────────────────────────────────┐    │
   │     │  USC primitive: ⟨s, t, σs, σt, π, τ, e⟩              │    │
   │     │  spatial / temporal / uncertainty / provenance /      │    │
   │     │  tier / embedding                                     │    │
   │     └──────────────────────────────────────────────────────┘    │
   │                                                                  │
   │   ┌──────────────┐     ┌──────────────┐     ┌──────────────┐   │
   │   │  Cognitive   │     │  Temporal    │     │  Spatial     │   │
   │   │  Context     │ ◄─► │  Cascade     │ ◄─► │  Spatial     │   │
   │   │  Vault       │     │  (existing)  │     │  Memory      │   │
   │   │  ★ THIS PLAN │     │  (v2)        │     │  (v3+)       │   │
   │   └──────────────┘     └──────────────┘     └──────────────┘   │
   │           ▲                    ▲                    ▲           │
   │           │                    │                    │           │
   │   ┌───────┴────────────────────┴────────────────────┴───────┐  │
   │   │            Adapter layer (per source)                   │  │
   │   │  Slack, Gmail, Drive, Calendar, Zoom, agent logs,       │  │
   │   │  Splunk, sensors, drones, calls, ...                    │  │
   │   │  → each emits USC primitives in its tier                │  │
   │   └─────────────────────────────────────────────────────────┘  │
   │                                                                  │
   │   ┌─────────────────────────────────────────────────────────┐  │
   │   │  Reasoning engine: USC cross-tier match + propagation   │  │
   │   │  C(p, Q) = exp(-ds²/2(σs²+rs²)) · exp(-dt²/2(σt²+rt²))  │  │
   │   └─────────────────────────────────────────────────────────┘  │
   └──────────────────────────────────────────────────────────────────┘
                              ▲
                              │
   ┌──────────────────────────┴──────────────────────────────────┐
   │  Digital Operators (MetisOS)                                │
   │   - cv_search / cv_read / cv_list / cv_push (today)         │
   │   - usc_query (new, cross-tier) — added in Phase 3          │
   └──────────────────────────────────────────────────────────────┘
```

The thesis: **CV stops being "a smart org search engine" and becomes "the cognitive tier of the world model."** Once Cascade and Spatial Memory ship behind the same USC primitive, the three tiers compose into a queryable world model. CV's plan is to get its substrate ready first.

---

## The USC primitive — concrete schema

Extending today's Mongo `versions` document (additions marked ★):

```js
{
  // ── existing fields ──────────────────────────────────────────────
  workspace_id: "ws-mngwr1n8-uhqfgq",        // multi-tenant partition
  uri: "ctx://ws-mngwr1n8-uhqfgq/decisions/sso-mfa-rollout",  // semantic id
  version: 3,
  author_id: "op-titan-...",
  summary: "auto-captured from #leadership-decisions on 2026-05-18",
  content_hash: "abc123...",                  // SHA-256 → blob
  content_bytes: 4823,
  created_at: "2026-05-18T14:15:00Z",
  text_extract: "...",                        // for FTS
  headline: "MFA rollout ship date",
  first_paragraph: "We will ship MFA on...",
  word_count: 312,
  doc_kind: "decision",
  embedding: [0.023, ...],                    // 768d Nomic, L2-normalized — becomes e in USC

  // ── USC primitive (additions) ────────────────────────────────────
  usc: {                                       // ★
    spatial: {                                 // ★
      s: [10.0, 13.0, 0.0] | null,             // 3-vec in defined frame; null for non-spatial cognitive
      frame: "ws-hq-room-c" | null,            // frame identifier; resolves to coord system
      σs: 5.0,                                 // uncertainty radius (meters); ∞ for null-spatial
    },
    temporal: {                                // ★
      t: "2026-05-18T14:15:00Z",               // primary; defaults to created_at if no source timestamp
      σt: 1.0,                                 // uncertainty (seconds); large for retrospective decisions
    },
    provenance: {                              // ★ replaces / extends today's `summary`
      source_type: "slack_message",            // slack_message | email | drive_doc | zoom_call | agent_log | manual_upload | ...
      source_uri: "https://slack.com/...",     // stable external URL
      derivation_chain: [                      // optional — if this primitive is derived from another
        { uri: "ctx://ws-.../calls/customer-x-2026-05-15", relation: "informed-by" }
      ],
      fidelity: "high" | "medium" | "low",     // source quality
      captured_at: "2026-05-18T15:00:00Z",     // when this primitive was created in CV
      captured_by: "op-titan-abc",             // which actor (usually an operator) ingested it
    },
    tier: "cognitive",                         // ★ cognitive | temporal | spatial | agent — coarse for now; URI domain refines
  },
}
```

### Why `usc` is a nested object, not flattened

- Keeps the existing top-level shape stable (less risk of accidental field collisions; clearer migration story)
- Future-proof: when the spatial tier ships, its primitives carry the same `usc` block but with non-null `spatial.s`
- Query-side: a single Mongo aggregation can match against `usc.temporal.t`, `usc.spatial.s`, etc., without ambiguity

### Why some existing fields stay top-level (not folded into `usc`)

- `embedding` stays top-level for backwards compat with hybrid search code; logically it's `usc.e`. We document the equivalence but don't move the bytes — saves a write migration.
- `uri` stays top-level — it's the index key. Logically it's part of `usc.provenance.identifier` for cognitive-tier artifacts, but moving it would touch every query.
- `workspace_id` stays top-level — it's the partition key. Cross-tier queries always start with workspace.

### SQLite-side schema (self-host path)

Add columns to the `versions` table:

```sql
ALTER TABLE versions ADD COLUMN usc_spatial_s        TEXT;      -- JSON [x, y, z] or NULL
ALTER TABLE versions ADD COLUMN usc_spatial_frame    TEXT;      -- frame id or NULL
ALTER TABLE versions ADD COLUMN usc_spatial_sigma    REAL;      -- meters
ALTER TABLE versions ADD COLUMN usc_temporal_t       TEXT;      -- ISO timestamp
ALTER TABLE versions ADD COLUMN usc_temporal_sigma   REAL;      -- seconds
ALTER TABLE versions ADD COLUMN usc_provenance       TEXT;      -- JSON blob
ALTER TABLE versions ADD COLUMN usc_tier             TEXT;      -- 'cognitive' | 'temporal' | 'spatial' | 'agent'
```

V7 migration in `proto/src/db.ts`. Nullable; existing rows work unchanged.

---

## Adapter contract

Every source pipeline implements one interface:

```typescript
interface UscAdapter<RawEvent> {
  readonly source_type: string;  // 'slack_message' | 'gmail' | etc.

  /** Normalize a raw source event into a USC-shaped artifact ready for cv_push. */
  normalize(event: RawEvent, ctx: AdapterContext): Promise<UscArtifact>;

  /** True if this raw event represents signal (vs noise) and should be captured. */
  isSignal(event: RawEvent, ctx: AdapterContext): Promise<boolean>;
}

interface AdapterContext {
  workspace_id: string;
  actor_id: string;            // the operator running the adapter
  workspace_frame?: string;    // default spatial frame for this workspace (null for remote-only orgs)
  llm: LlmClient;              // for distillation / signal classification
}

interface UscArtifact {
  // ── identification ─────────────────────────────────────
  uri: string;                   // ctx://{ws}/{domain}/{slug} — deterministic from source id (idempotency)
  name: string;
  content_type: string;
  content: Buffer | string;
  // ── USC primitive ──────────────────────────────────────
  usc: {
    spatial?: { s: [number, number, number]; frame: string; σs: number } | null;
    temporal: { t: string; σt: number };  // ISO + seconds
    provenance: {
      source_type: string;
      source_uri: string;
      derivation_chain?: Array<{ uri: string; relation: string }>;
      fidelity: "high" | "medium" | "low";
    };
    tier: "cognitive" | "temporal" | "spatial" | "agent";
  };
  // ── optional edges to existing artifacts ───────────────
  edges?: Array<{ target_uri: string; edge_type: string; summary?: string }>;
}
```

Adapters live in `proto/src/adapters/` (CV-internal) OR in agentpattern (for sources that need the operator runtime). Either way, they emit the same `UscArtifact` shape and call the same `cv_push` HTTP endpoint.

### Reference adapter implementations to ship in v1

- `proto/src/adapters/manual_upload.ts` — current dashboard upload path, wrapped as a USC adapter (`tier: "cognitive"`, `spatial: null`, `temporal: { t: upload_time, σt: 1 }`, `provenance: { source_type: "manual_upload", source_uri: dashboard_session }`)
- `proto/src/adapters/agent_write.ts` — Operator-authored artifacts (today's `cv_push`), wrapped (`tier: "agent"`, all spatial null, `temporal: { t: write_time, σt: 1 }`)
- `proto/src/adapters/legacy_artifact.ts` — synthesizes USC fields from existing artifacts during backfill (Phase 4)

External adapters (lives in agentpattern):
- `slack_decision_adapter` (Phase 5 / per `DISCUSS_cv_as_signal_corpus.md`)
- `gmail_contract_adapter` (later)
- `zoom_call_adapter` (later)

---

## Cross-tier query path

New StorageProvider method (interface signature):

```typescript
interface StorageProvider {
  // ── existing methods unchanged ──
  search(workspaceId: string, opts: SearchOpts): Promise<SearchHit[]>;

  // ── new: USC cross-tier query ──
  uscQuery(workspaceId: string, query: UscQuery): Promise<UscHit[]>;
}

interface UscQuery {
  // Optional spatial query (omit for tier-agnostic / cognitive-only queries)
  spatial?: { s_q: [number, number, number]; frame: string; r_s: number };
  // Optional temporal query (omit to search all time)
  temporal?: { t_q: string; r_t: number };  // ISO + seconds
  // Optional tier filter
  tier?: "cognitive" | "temporal" | "spatial" | "agent" | Array<...>;
  // Optional semantic query (Nomic-embedded for cosine)
  semantic_text?: string;
  // Standard
  actorId: string;
  limit?: number;
  threshold?: number;  // default 0.05 (matches Meridian)
}

interface UscHit {
  uri: string;
  artifact: ArtifactRecord;
  match_score: number;       // C(p, Q) from the Meridian formula
  spatial_distance?: number; // d_s in meters (if spatial query was given)
  temporal_distance?: number; // d_t in seconds
  semantic_score?: number;   // cosine if semantic_text was given
}
```

### Mongo implementation

Per Meridian's match formula, the query is an aggregation pipeline:

```typescript
const matchScore = {
  $multiply: [
    // exp(-ds²/(2(σs²+rs²)))
    spatial ? { $exp: { $negate: { $divide: [...] } } } : 1,
    // exp(-dt²/(2(σt²+rt²)))
    temporal ? { $exp: { $negate: { $divide: [...] } } } : 1,
    // cosine if semantic
    semantic_text ? cosineExpr : 1,
  ],
};
```

For spatial queries at scale, add a 2dsphere/3dsphere index on `usc.spatial.s`. For temporal at scale, add a regular index on `usc.temporal.t` (already implicit via `created_at`).

### SQLite implementation

Express the match in SQL using `exp(...)` (available via better-sqlite3 if compiled with math extensions; otherwise compute in JS over candidates). Pre-filter heavily by `usc_tier` + workspace before computing scores.

---

## Multi-tenant rules (unchanged + extended)

All existing rules from `PLAN_storage_provider_and_semantic_layer.md` still apply. USC adds three more:

1. **USC primitives never cross workspaces.** Even if two workspaces capture the same Slack thread, they get separate primitives. No shared-corpus semantics.
2. **Spatial frames are workspace-scoped.** `frame: "ws-hq"` is implicitly `frame: "ws-{workspaceId}/ws-hq"`. Two workspaces can have a "hq" frame; they're different frames.
3. **Cross-tier joins respect workspace.** A spatial query in workspace A only matches against artifacts (cognitive + temporal + spatial) in workspace A. The world-model formula composes — but the substrate stays multi-tenant safe.

---

## Phasing

Six phases. Phases 1-4 are CV-internal — they make CV USC-native without touching any external system. Phase 5 is the first real adapter. Phase 6 is the federation with Cascade (lives partly outside this repo).

Total estimate: **~6 weeks** of focused work.

---

### Phase 0 — Decisions + open-question resolution (0.5 day)

Before any code, resolve the open questions in this plan (see "Open questions" section below). Output: a short addendum doc capturing decisions. This unblocks the rest.

**Exit criteria:** all 6 open questions have answers; the addendum is committed to docs/.

---

### Phase 1 — USC fields in the schema, both backends (1 week)

**Goal:** add nullable USC fields to artifacts; existing data and code continue working; new writes can carry USC.

PRs:
- **1.1** Mongo: extend `MongoStorageProvider` to write `usc` object on commit. Read paths return it (nullable). Existing indexes unchanged.
- **1.2** SQLite: V7 migration adds the `usc_*` columns. `SqliteStorageProvider` writes/reads them; nullable so legacy rows work.
- **1.3** `StorageProvider` interface: extend `WriteRequest` to accept an optional `usc` block. Extend `VersionRecord` to surface it on reads.
- **1.4** `commitWrite` defaults: if caller doesn't pass `usc`, derive minimum-viable defaults — `tier: "cognitive"`, `temporal: { t: now, σt: 1 }`, `spatial: null`, `provenance: { source_type: "manual_upload", source_uri: "(unknown)", fidelity: "medium" }`. This is the "USC for everyone, even legacy callers" guarantee.
- **1.5** Mongo indexes: add `usc.temporal.t` ascending, `usc.tier` ascending (cheap); defer 2dsphere on `usc.spatial.s` until Phase 3 when spatial queries land.
- **1.6** Smoke: extend `mongo-e2e-smoke.ts` to write + read a USC-bearing artifact end-to-end; assert all fields round-trip.

**Exit criteria:** typecheck clean; all existing smokes still green; new "USC round-trip" smoke green; daemon boots in both backends; no public API changes visible to callers who don't opt into USC.

---

### Phase 2 — Adapter interface + reference adapters (1 week)

**Goal:** define the `UscAdapter` contract and ship three reference implementations.

PRs:
- **2.1** Interface in `proto/src/adapters/types.ts`. Document the contract; include a `null` adapter for tests.
- **2.2** `proto/src/adapters/manual_upload.ts` — wrap today's dashboard upload path. Every dashboard upload now produces a USC primitive (tier: cognitive; spatial: null; temporal: now).
- **2.3** `proto/src/adapters/agent_write.ts` — wrap today's `cv_push` from operators. Every operator write now produces a USC primitive (tier: agent).
- **2.4** `proto/src/adapters/legacy_artifact.ts` — synthesizes USC for existing artifacts using their `created_at` + URI-derived heuristics. Used during backfill (Phase 4).
- **2.5** Route integration: `POST /artifacts` calls the appropriate adapter based on context (dashboard session → manual_upload; cv_xxx token → agent_write). The route itself shrinks; logic moves into adapters.

**Exit criteria:** every new write through every code path produces a USC-bearing artifact. typecheck + smoke green.

---

### Phase 3 — Cross-tier query in the StorageProvider (1 week)

**Goal:** ship `uscQuery` as a backend-agnostic provider method. Expose via `/usc/query` HTTP endpoint + `usc_query` operator tool.

PRs:
- **3.1** `StorageProvider.uscQuery` interface signature; `UnsupportedModeError`-style fallback for adapters that don't implement it (SQLite path supports temporal + tier + semantic; spatial defers).
- **3.2** Mongo implementation: aggregation pipeline with the Meridian match formula. Add 2dsphere index on `usc.spatial.s` (sparse — only for primitives that have spatial coords).
- **3.3** SQLite implementation: pre-filter by workspace + tier + temporal window, compute Gaussian decay in JS over the candidate set (workspace-sized data fits in memory).
- **3.4** Route: `GET /usc/query?spatial=...&temporal=...&tier=...&q=...` returns `UscHit[]`. Auth + workspace-scoped.
- **3.5** Operator tool: add `usc_query` to the MetisOS chat tools (alongside today's `cv_search`). The system prompt nudges "use `usc_query` when the question involves location, time, or cross-tier evidence; use `cv_search` for org-knowledge questions."
- **3.6** Smoke: end-to-end USC query against the existing demo workspace. Verify spatial-null artifacts match temporal queries cleanly.

**Exit criteria:** USC queries work against the production Helios demo workspace; cross-tier semantics demonstrated (even if today everything is cognitive — spatial / temporal tiers will arrive later, the query path is ready).

---

### Phase 4 — Backfill existing artifacts with derived USC (0.5 week)

**Goal:** every existing artifact in production gets a USC primitive synthesized from its existing fields. After this phase, `usc.tier IS NULL` returns zero rows.

PRs:
- **4.1** `proto/scripts/backfill-usc.ts` — iterates over every version where `usc` is null. Uses `legacy_artifact` adapter to derive:
  - `tier: "cognitive"` (everything currently in CV is cognitive)
  - `temporal: { t: version.created_at, σt: derive_from_doc_kind(doc_kind) }` — postmortems get small σt (they refer to a specific moment); design docs get large σt (they refer to ongoing strategy); notes get medium.
  - `spatial: null` (no current artifact has spatial coords)
  - `provenance: { source_type: "legacy", source_uri: version.uri, fidelity: "medium", captured_at: version.created_at, captured_by: version.author_id }`
- **4.2** Resumable, idempotent, batched (1000 versions per pass).
- **4.3** Run against production after staging verification.

**Exit criteria:** 100% of versions have `usc` populated; Mongo count of `{usc: null}` returns 0; smoke confirms USC queries work against backfilled data.

---

### Phase 5 — First external adapter: Slack decisions (1.5 weeks)

**Goal:** prove the adapter pattern with a real source. Slack first per `DISCUSS_cv_as_signal_corpus.md` reasoning. Adapter lives in agentpattern (since it needs OAuth + the operator runtime), pushes USC primitives to CV via HTTP.

PRs (lives in `/root/agentpattern`):
- **5.1** Slack OAuth connector + per-org credential storage (extends today's connector pattern)
- **5.2** Listener service (PM2-managed) that polls monitored channels every 5min
- **5.3** Signal classifier (LLM step: "is this thread a decision/commitment, or noise?")
- **5.4** Distillation step (LLM step: "summarize this decision-thread into a CV-ready artifact")
- **5.5** USC-shaping: wrap the distillation output as a `UscArtifact` with full provenance (`source_type: "slack_message"`, `source_uri: <permalink>`, `temporal: { t: <thread_start>, σt: <thread_duration> }`, `tier: "cognitive"`)
- **5.6** Push to CV's `POST /artifacts` (handles 409 idempotency cleanly)
- **5.7** UI: operator config page shows "Slack decisions captured: N from #channel; last 5min ago"

**Exit criteria:** opt in a test workspace to a test Slack channel. Post a "we decided X" thread. Within 5min, a USC primitive lands in CV. `usc_query` for "what did we decide" returns it. Click-through to original Slack thread works.

---

### Phase 6 — Cascade federation (concrete spec, grounded in Cascade's actual shape) (1 week — split CV-side ~3-5 days + Cascade-side ~3-5 days, parallel)

**Goal:** USC queries can cross from CV (cognitive tier) into Cascade (temporal tier) and synthesize answers from both. The protocol used is the federation contract from `docs/SPEC_usc_protocol.md` — once this is wired, any future platform that implements the spec plugs in the same way.

**What Cascade actually is** (from reading `/root/cascade/`):
- Python + NumPy + SQLite + http.server, lives on Linode `172.233.213.197`
- Two primitive types map to USC:
  - **Events** (sanction, port_closure, market_crash, etc.) — discrete, time-bounded, attributable. Native USC primitives: `tier: "temporal"`, `temporal: {t, σt}`, `spatial: null` (or derived from affected entities), `embedding: null` in v1, `provenance: {source_type: "cascade_event", source_uri: ".../events/{guid}", derivation_chain: [{source_uri: rss_article}]}`.
  - **Trajectory snapshots** — derived on demand from the simulation state at time t. Generated by query, not stored. This is the whitepaper §4.4 "propagation as primitive generation" pattern in operation.
- Cascade has NO embeddings in v1. Federated semantic queries match against event_type names + provenance text (RSS headlines). Good enough until Cascade adds Nomic.
- Cascade is multi-tenant via `X-Org-Id` (same pattern CV uses).

**Cascade-side PRs (in `/root/cascade`):**
- **6.C.1** Add `POST /api/usc/query` endpoint conforming to `SPEC_usc_protocol.md §6 Query Interface`. Accepts a `UscQuery` JSON; validates auth + X-Org-Id; translates query to Cascade-internal:
  - temporal window → events in window + trajectory samples at `t_q`
  - `tier: "temporal"` → only Cascade primitives (always satisfied)
  - `semantic_text` → lexical match against event_type + article headlines (no embedding yet)
  - `spatial` → ignored in v1; logged for future entity-location work
- **6.C.2** Response: `{hits: UscHit[]}` per `SPEC §6.2`. Each hit carries the canonical `usc` block — Cascade's internal event model translates outward to USC.
- **6.C.3** Auth: validate the CV daemon's bearer token (either a shared service key or Cascade-side issued API key). Same `X-Org-Id` discipline as Cascade's existing routes.
- **6.C.4** Smoke: hit `POST /api/usc/query` with `{temporal: {t_q: <last week>, r_t: 86400}, tier: "temporal"}` against the live Cascade instance, get back temporal primitives for last week's events.

**CV-side PRs (in `/root/filetesting/proto`):**
- **6.V.1** New module `proto/src/storage/federation/cascade.ts` — `CascadeFederationAdapter`. Implements one method: `query(workspaceId, uscQuery) → UscHit[]`. POSTs to Cascade per `SPEC §6`; passes through `X-Org-Id`; uses a `CASCADE_BASE_URL` + `CASCADE_API_KEY` env pair.
- **6.V.2** Federation registry in `proto/src/storage/federation/registry.ts` — list of registered remote tier implementations. v1 = just Cascade; future = Spatial Memory, others. Designed so adding a new federated platform is one entry + one adapter class.
- **6.V.3** Extend `MongoStorageProvider.uscQuery` to fan out: local Mongo for tier ∈ {cognitive, agent, spatial} OR tier omitted; Cascade for tier ∈ {temporal} OR tier omitted. Results fused via the federation registry's `mergeHits()` helper that applies confidence aggregation per whitepaper §4.3 (geometric mean across same-uri hits, weighted by tier confidence).
- **6.V.4** Update `usc_query` operator tool's description to surface cross-tier semantics: "queries both org knowledge (CV) and operating-environment events (Cascade) automatically; use tier filter only when scoping deliberately."
- **6.V.5** Smoke: end-to-end cross-tier query against the live Helios demo + live Cascade. Verify: a query like "what happened with sanctions on China last week" returns Cascade temporal events AND any CV cognitive artifacts about it, fused into one ranked result set.

**v1 success criterion: the canonical cross-tier query works.**
> *"What happened in [our operating environment / market segment / region] last week, and what did we decide about it?"*

Decomposes naturally:
- *"What happened"* → Cascade temporal primitives (events in the time window, matched by tier + temporal)
- *"What did we decide"* → CV cognitive primitives (decisions in the same window, matched by tier + semantic)
- Reasoning engine fuses; user sees a single answer with both sources cited with explicit confidence.

This is the whitepaper §4.5 worked example, instantiated against real data. When this works end-to-end, the world-model thesis has its proof of execution — not its proof of architecture (already shipping), its proof that joining cognitive + temporal tiers across federated platforms produces answers no single platform could produce alone.

**Exit criteria:** the canonical query above returns fused results in <500ms p95; both source platforms cite correctly with click-through provenance; confidence aggregation is honest (low confidence reported as low); SPEC §6 conformance test suite passes against both CV's local impl AND Cascade's federated impl.

---

## v2+ scope (explicitly deferred from this plan)

Captured here so they don't bleed in:

- **Spatial Memory tier integration** — needs Spatial Memory itself shipped first; the USC substrate is ready, the bridge is mechanical when SM lands
- **Propagation across tiers** — extending Cascade propagation to produce projected USC primitives across cognitive + temporal + spatial (whitepaper §3.4 / §4.4). v3 work.
- **Multimodal embeddings** — text + image + video in a unified embedding space (whitepaper §8.1 calls out the alignment risk). For now, Nomic 768d text-only; multimodal comes when Spatial Memory needs it.
- **2dsphere / 3dsphere indexes on `usc.spatial.s` at massive scale** — Phase 3 adds sparse 2dsphere; if a single workspace's spatial corpus exceeds ~100k primitives, evaluate Atlas's geospatial indexes or specialized spatial DB.
- **Geographic sharding** — USC's spatial primitive enables shard-by-region; we won't until we have an EU-residency customer or > 1 region of deployment.
- **Owned embedding model** — per whitepaper, Layer 3 ownership is "vendor today, owned over time." Stay on Nomic until volume justifies fine-tuning our own.
- **Re-processing existing artifacts when LLM logic improves** — for Slack-style adapters, when the distillation prompt improves, do we re-run against historical Slack data and emit new USC primitives with `supersedes` edges? Probably yes, but mechanism is a separate plan.
- **Owned reasoning engine** — today the chat route uses Anthropic. Whitepaper §3.4 envisions an owned reasoning engine. Out of scope.
- **DLP / PII filtering in adapters** — adapters need a pluggable filter step ("redact, skip, or capture?"). Outline the interface in this plan; implementation is per-source.

---

## Risks + mitigations

### R1: Schema migration on freshly-cutover Mongo production

We just (today) cutover production to Mongo. Adding USC fields to every version doc is a write-heavy migration on the same dataset. **Mitigation:** Phase 1 makes USC fields nullable; Phase 4 backfills lazily (read-modify-write in batches with retry); no hard cutover. Production keeps working at every step. Rollback = `db.versions.updateMany({}, {$unset: {usc: ""}})`.

### R2: Embedding alignment risk (whitepaper §8.1)

Nomic 768d is text-only. When spatial / multimodal arrives, embeddings from different modalities need to live in a shared space for the cosine term of the match formula to be meaningful across tiers. **Mitigation:** Phase 1-4 are text-only; cross-modal semantic search defers to Spatial Memory landing. Document the embedding interface as pluggable (already is — `EmbedProvider`) so swapping in a multimodal model is a class swap.

### R3: USC query performance at scale

The match formula `C(p, Q)` requires computing exp() and distances for every candidate primitive. For huge workspaces (>100k primitives), naive scans are slow. **Mitigation:** every query pre-filters by `workspace_id + tier + temporal window` before scoring. Spatial uses 2dsphere index (sparse) for spatial-bearing primitives. Temporal uses btree on `usc.temporal.t`. For semantic, defer to today's in-process cosine pipeline (or swap-in Qdrant). The compositional structure (`exp(...) · exp(...) · cosine`) means filters compose cleanly.

### R4: Adapter discipline (signal vs noise)

Per `DISCUSS_cv_as_signal_corpus.md`, the value of CV depends on what we *don't* capture. If Slack adapter captures every message, CV becomes noisy. **Mitigation:** the adapter contract explicitly separates `isSignal(event) → boolean` from `normalize(event) → UscArtifact`. Adapters that can't classify signal-vs-noise reliably should fail closed (capture nothing). Default heuristic: LLM classification per item; record the classification reason in `provenance.captured_by`.

### R5: Provenance chain depth + integrity

Derivation chains can spiral — a Slack decision derived from a customer call derived from a support ticket → ten links deep. **Mitigation:** cap chain depth at 3 levels in the adapter contract; if you need more, you're probably modeling wrong (edges, not chains). Always preserve the immediate parent URI.

### R6: "tier" taxonomy drift

If every team adds new tier labels (`cognitive/personal`, `cognitive/org`, `cognitive/agent`, `agent/operator`, `agent/sub-agent`), the tier filter becomes meaningless. **Mitigation:** ENUM-style validation in the adapter contract; tier additions require code change, not a free-text field. Start with the whitepaper's three (`cognitive`, `temporal`, `spatial`); add `agent` if needed for operator-action provenance.

---

## Open questions — DECIDED (Phase 0 complete, 2026-05-18)

All 6 questions decided per the recommendations below; Phase 1 unblocked. Decisions are committed; revisiting them requires a follow-up plan doc.

1. **What's the default `frame` for cognitive artifacts in a workspace with no spatial primitives?**
   - Option a: `null` everywhere (cleanest; queries with spatial filters just won't match cognitive artifacts)
   - Option b: every workspace gets an implicit default frame `ws-{id}/default` with infinite uncertainty (slightly weird but lets cognitive artifacts match wide spatial queries)
   - **Recommend: a (null).** Cognitive artifacts truly don't have spatial; null is honest. Wide-radius spatial queries can opt-in to include null-spatial via a `include_aspatial: true` flag.

2. **Embedding alignment strategy (when multimodal arrives).**
   - Option a: project all modalities into Nomic's 768d space (cheap, lossy)
   - Option b: bigger unified space (e.g. 1024d) re-trained on aligned multimodal corpus (expensive, better)
   - **Recommend: a for now.** Single text space until Spatial Memory creates real demand for cross-modal matching. The decision can be revisited then.

3. **Cascade integration model: federated or unified?** — **DECIDED: federated.**
   Grounded in Cascade's actual shape (read `/root/cascade/` 2026-05-18):
   - Cascade is a separate codebase + separate runtime (Python/NumPy/SQLite) on a separate Linode (`172.233.213.197`).
   - Cascade's native primitives are continuous time-series vector states + discrete shock events — not naturally one-to-one with CV's discrete artifact-with-embedding model.
   - Rewriting Cascade's simulation engine to write USC primitives into a shared Mongo store would mean replacing its core numpy state machinery for no operational win.
   - Federation cost = one HTTP endpoint on each side (`POST /api/usc/query`) + an adapter class in CV. Latency = ~50ms RTT public internet (likely 5-15ms over VPC if/when we put both behind one). Both well within the <500ms p95 target.
   - The federation contract is generic enough that Spatial Memory (when it ships) plugs in via the SAME pattern — register an adapter, conform to SPEC §6, done.
   - Per SPEC §3, this is the standard model: every platform owns its native store + exposes the USC query interface. CV is one of N platforms, not "the" store.

4. **Provenance chain depth.**
   - **Recommend: cap at 3 levels.** Beyond that, use edges. Direct parent always present; deeper chain optional.

5. **Tier taxonomy.**
   - **Recommend: start with whitepaper's three (cognitive, temporal, spatial) + add `agent` for operator-attributable writes.** Refine to subdomains via URI segments, not tier labels (e.g. `ctx://{ws}/agent-actions/...` for agent-tier writes — the `tier` field is `agent`, the URI domain is `agent-actions`).

6. **Sharding strategy for global scale.**
   - **Recommend: workspace_id remains primary partition. Geographic sharding deferred until first real EU/multi-region customer.** The USC primitive's spatial coord enables shard-by-region later without rewriting; design partition keys to allow it.

---

## Inventory of files touched

New:
- `proto/src/adapters/types.ts` (UscAdapter interface)
- `proto/src/adapters/manual_upload.ts`
- `proto/src/adapters/agent_write.ts`
- `proto/src/adapters/legacy_artifact.ts`
- `proto/scripts/backfill-usc.ts`
- `docs/PLAN_usc_as_cv_substrate.md` (this doc)
- `docs/STATUS_usc_as_cv_substrate.md` (write at end of ship)
- `docs/RUNBOOK_usc_ops.md` (USC query ops + backfill recipe)

Modified:
- `proto/src/storage/types.ts` — `WriteRequest`, `VersionRecord`, new `uscQuery` method
- `proto/src/storage/sqlite/provider.ts` — V7 migration; USC read/write
- `proto/src/storage/mongo/provider.ts` — USC fields in commit + read; uscQuery aggregation
- `proto/src/db.ts` — V7 migration helper
- `proto/src/routes/artifacts.ts` — calls adapter (manual_upload or agent_write) per context
- `proto/src/routes/usc.ts` (new) — `GET /usc/query`
- `proto/src/routes/chat.ts` — add `usc_query` tool alongside `cv_search`
- `docs/DISCUSS_cv_as_signal_corpus.md` — revise to lead with USC primitive (the doc captured the right pattern but the wrong primitive)

Cross-repo:
- `/root/agentpattern/` — Slack adapter implementation (Phase 5)
- Cascade repo (location TBD) — `/usc/query` endpoint (Phase 6)

---

## Success criteria for the whole plan

- Every CV artifact (existing + future) carries a full USC primitive
- `uscQuery` works end-to-end: cross-tier, multi-tenant safe, sub-200ms p95 on the demo workspace
- The Slack adapter proves the pattern works for at least one external source
- Cascade federation demonstrates a query that genuinely spans cognitive (CV) and temporal (Cascade) tiers
- The whitepaper's §4.5 worked example is reproducible against real data
- Self-host SQLite path keeps working (USC fields nullable, defaults synthesized)
- All existing operators (cv_search via Operators in MetisOS) continue working without modification
- Open questions all have committed decisions; future phases can proceed without re-litigating

When all of that's true, CV is the cognitive tier of the world model. The substrate is ready for Cascade to plug in, for Spatial Memory to plug in, and for adapters from any source to feed it. The world-model thesis from the whitepaper has a real foundation, not just a roadmap.

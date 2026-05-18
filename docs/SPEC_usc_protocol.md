# SPEC — USC Protocol v1

**Status:** Authoritative. Implementations MUST conform to this document.
**Version:** 1.0.0
**Date:** 2026-05-18
**Reference implementation:** Context Vault (`/root/filetesting/proto/`)
**Companion docs:**
- `/root/meridian/docs/usc_whitepaper.md` — the world-model thesis this protocol serves
- `/root/filetesting/docs/PLAN_usc_as_cv_substrate.md` — how CV adopts this protocol

---

## 1. Purpose + scope

This document specifies the **Unified Spatiotemporal Coordinate (USC) Protocol** — the substrate every platform in the MetisOS world model implements so that cross-platform queries compose into a single coherent answer.

The protocol defines:

- The canonical shape of a **USC primitive** (§4)
- The **tier taxonomy** every platform places its primitives into (§5)
- The **query interface** every platform exposes (§6)
- The **federation contract** for multi-platform query composition (§7)
- **Multi-tenancy** requirements (§8)
- **Provenance + derivation** rules (§9)
- **Versioning + extensions** (§10)
- A **conformance test suite** that any implementation can run against itself (§11)

### Why this exists

MetisOS positions itself as a **world model** for organizations — three memory tiers (cognitive, temporal, spatial) addressable as one substrate, per the USC whitepaper. For that thesis to hold in practice, the platforms implementing each tier must speak a shared protocol. Without it, cross-tier joins degrade into ad-hoc integrations and the world-model promise collapses into "three databases with different APIs."

This spec is the contract. Context Vault implements it (cognitive tier). Cascade implements it (temporal tier). Spatial Memory will implement it (spatial tier). Future platforms — capability surfaces, vertical applications, agent runtimes — implement it. They compose by virtue of conforming.

### Out of scope

- **Storage internals.** Platforms choose their own storage (Mongo, SQLite, Postgres, time-series DBs). The spec governs the interface, not the backing store.
- **Embedding model selection.** Implementations choose embedders (Nomic, Voyage, OpenAI, Gemini, owned). The spec governs the field shape (`float[]`, dimensionality declared per-platform), not the model.
- **Propagation algorithms.** The spec defines how propagated primitives are *represented* (§4.6) — not how they're computed.
- **Authentication.** Platforms use whatever auth makes operational sense (Firebase, API keys, mTLS). The spec governs the headers (§7.3) — not the issuer.
- **UI / agent surfaces.** This is a substrate protocol. How Operators, dashboards, or operators surface results is up to the consuming surface.

---

## 2. Conformance terms

This spec uses [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) keywords: **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, **MAY**.

A platform is **USC-conformant at version N.M.P** if it implements every MUST in this document at version N.M.P or earlier. Conforming platforms MUST advertise this via the `/api/usc/info` endpoint (§6.4).

Three conformance levels exist:

- **L1 — Read-only conformant:** implements §6.1 (`POST /api/usc/query`) and §6.4 (`GET /api/usc/info`). Other platforms can query you; you don't query others.
- **L2 — Federation-conformant:** L1 + can query other USC platforms via the federation contract (§7). Required for any platform whose queries logically span multiple tiers.
- **L3 — Full conformant:** L2 + supports primitive write-back from other platforms (§6.3, `POST /api/usc/ingest`). Required only for platforms acting as ingestion targets for cross-platform pipelines.

Context Vault SHOULD be L3 (it accepts ingest from agentpattern adapters). Cascade SHOULD be L2 (it queries CV during reasoning but doesn't accept external writes — its primitives are simulation-generated). Spatial Memory will likely be L2.

---

## 3. The platform model

Every USC-conformant platform is a **tier implementation**. A platform:

- Owns its native store (free choice of database, schema, write model)
- Owns its native ingestion (free choice of how primitives are created — manual upload, source pipeline, simulation, capture)
- Exposes the USC query interface (§6) translating its native store into USC primitives for queries
- Declares which **tiers** it serves (§5) and which **provenance source types** it emits (§9)
- MAY federate to other USC platforms (§7) when its reasoning needs cross-platform evidence

A platform is **not** required to natively store every field of a USC primitive. It MAY synthesize missing fields at query time (e.g. CV doesn't store spatial coords for most cognitive artifacts; it returns `spatial: null` and uses `σs: Infinity` to indicate non-spatial). It MUST NOT fabricate fields with false precision.

There is no "central" USC platform. CV is the **reference implementation**, not the master. The world model emerges from N conformant platforms federating, not from one platform that holds everything.

---

## 4. The USC primitive

### 4.1 Canonical shape

Every primitive returned over the USC protocol MUST conform to:

```typescript
interface UscPrimitive {
  // ── identity ────────────────────────────────────────────────────
  /** Stable, unique identifier in the issuing platform. SHOULD be content-derived or
   *  deterministic so re-ingesting the same source produces the same id. */
  identifier: string;

  /** Optional human-meaningful URI. Conforming platforms SHOULD use the `ctx://` URI
   *  scheme `ctx://{workspace}/{domain}/{slug}` for primitives a human might reference
   *  by name. MAY be the same as `identifier`. */
  uri?: string;

  // ── workspace partition (multi-tenant safety) ───────────────────
  /** The workspace this primitive belongs to. MUST be present. MUST match the
   *  `X-Org-Id` of the request returning it. Cross-workspace primitives do not exist. */
  workspace_id: string;

  // ── USC coordinate tuple (the substrate) ───────────────────────
  /** Spatial coordinate. `null` for primitives without inherent location. */
  spatial: {
    /** 3-vector in the named frame. */
    s: [number, number, number];
    /** Frame identifier. Workspace-scoped: e.g. "ws-hq/main-floor". */
    frame: string;
    /** Uncertainty radius in meters. */
    σs: number;
  } | null;

  /** Temporal coordinate. MUST be present (use creation time if no source time). */
  temporal: {
    /** ISO 8601 UTC timestamp. */
    t: string;
    /** Uncertainty radius in seconds. Use a small value (~1s) for events with precise
     *  timestamps; large values (>86400s) for retrospective decisions or summaries. */
    σt: number;
  };

  /** Provenance — see §9 for full schema. */
  provenance: UscProvenance;

  /** Tier label. See §5 for taxonomy. */
  tier: "cognitive" | "temporal" | "spatial" | "agent";

  /** Semantic embedding. `null` if the platform has not embedded this primitive.
   *  When present, MUST be L2-normalized. Dimensionality declared per-platform via
   *  /api/usc/info; cross-platform fusion handles dim mismatches per §7.4. */
  embedding: number[] | null;

  // ── platform-specific payload (free-form) ──────────────────────
  /** Platform-specific data. Consumers MAY ignore. Conforming platforms SHOULD use
   *  consistent shapes per tier (e.g. cognitive payload includes `name`, `headline`,
   *  `content_preview`; temporal payload includes `event_type`, `severity`). */
  payload?: Record<string, unknown>;
}
```

### 4.2 Identity rules

- `identifier` MUST be stable across re-ingests of the same source. Content-addressed hashes (SHA-256 of normalized content) are RECOMMENDED.
- `identifier` MUST be unique within a `(workspace_id, identifier)` tuple. Two primitives with the same id in the same workspace MUST refer to the same logical entity.
- `uri` is OPTIONAL but RECOMMENDED for cognitive-tier primitives that humans reference (decisions, docs, contracts). Temporal events typically use only `identifier`.

### 4.3 Spatial rules

- `spatial: null` means "no inherent location" (e.g. a Slack decision made by a remote-only team). Conformant queries (§6.1) MUST handle `null` correctly: queries with a spatial term MAY include null-spatial primitives via an explicit `include_aspatial: true` flag (default false).
- `frame` identifiers are workspace-scoped. `frame: "hq"` in workspace A is a different frame from `frame: "hq"` in workspace B. Platforms SHOULD use `{workspace_id}/{local-name}` to disambiguate when serializing.
- `σs` MUST be > 0 when `s` is present. `σs: Infinity` (encoded as a large sentinel value, RECOMMENDED `1e9`) MAY be used to express "located but uncertainty radius effectively infinite."

### 4.4 Temporal rules

- `t` MUST be ISO 8601 with timezone (typically UTC). Local-time timestamps are FORBIDDEN.
- `σt` MUST be > 0. For events with precise machine-recorded timestamps, σt ≤ 1 is typical. For human decisions referenced retrospectively, σt may be hours or days.
- For projected (future) primitives (§4.6), `t` MAY be in the future relative to the request time. Implementations MUST distinguish these via `provenance.fidelity = "projected"` (§9.2).

### 4.5 Embedding rules

- `embedding` MUST be `null` OR `number[]`. When present, MUST be L2-normalized (cosine similarity = dot product).
- Dimensionality is declared per-platform via `/api/usc/info`. Federation queries with a `semantic_text` term embed once per target platform using the platform's declared embedder.
- Conforming platforms MAY use different embedding models for different tiers within their own primitives. They MUST declare this in `/api/usc/info`.

### 4.6 Projected primitives

A projected primitive is one whose temporal coordinate is in the future relative to creation time, generated by a propagation engine (Cascade-style cascade propagation, simulation, scenario projection).

- Projected primitives MUST be marked via `provenance.fidelity = "projected"`.
- Projected primitives MUST include `provenance.derivation_chain` listing the source primitives the projection is derived from (§9).
- Consumers MUST surface "projected" distinctly from "observed" in any user-visible output. Mixing them in a result list without distinction is FORBIDDEN.

---

## 5. Tier taxonomy

The tier field has FOUR canonical values in v1. Extensions are not permitted in v1; revisit in v2 if needed.

| Tier | What it holds | Example primitives | Reference platform |
|---|---|---|---|
| `cognitive` | What the organization knows: decisions, documents, contracts, meeting outcomes, transcribed knowledge | A Slack decision artifact, a signed contract, a customer-call summary, a postmortem | Context Vault |
| `temporal` | What is happening in the org's operating environment: events, market moves, supply chain disruptions, regulatory changes, sensor telemetry | A "China imposes sanctions on chips" event, a market crash event, a port closure | Cascade |
| `spatial` | What physically exists: buildings, rooms, facilities, equipment, terrain | A Gaussian splat region of a building, a captured drone scene, a sensor location | Spatial Memory (v3+) |
| `agent` | What an agent has done: tool calls, actions taken, agent-attributable writes that should be auditable but distinguishable from user-authored cognitive | An operator's `cv_push` write, a tool invocation log, an agent's projection | Context Vault, agentpattern |

### 5.1 Finer-grained classification

Sub-classification within a tier MUST live in `provenance.source_type` (§9), NOT in the tier field. Examples:

- `tier: "cognitive"`, `source_type: "slack_decision"` — a captured Slack thread
- `tier: "cognitive"`, `source_type: "contract"` — a signed contract
- `tier: "temporal"`, `source_type: "cascade_event"` — a Cascade simulation event
- `tier: "temporal"`, `source_type: "rss_article"` — a raw RSS article (Cascade input)

This keeps the tier taxonomy small (4 values, never grows in v1) while allowing arbitrary refinement at the provenance layer.

### 5.2 Multi-tier primitives

A primitive MUST belong to exactly one tier. A document that "spans" tiers (e.g. a meeting note about a physical event) is split into multiple primitives joined by edges (§9.3): one cognitive primitive (the meeting note), one temporal primitive (the event), edged with `cites` or `informed-by`.

---

## 6. Query interface

Every USC-conformant platform MUST expose these endpoints at the path prefix `/api/usc/`. The path prefix is fixed; the host + scheme is platform-specific.

### 6.1 `POST /api/usc/query` — the core query (L1 MUST)

Request:

```typescript
interface UscQueryRequest {
  // ── workspace scope (multi-tenant safety) ─────────────────────
  /** Conveyed via X-Org-Id header; not duplicated in body. */

  // ── optional spatial filter ───────────────────────────────────
  spatial?: {
    s_q: [number, number, number];
    frame: string;
    r_s: number;
  };

  // ── optional temporal filter ──────────────────────────────────
  temporal?: {
    t_q: string;  // ISO 8601 UTC
    r_t: number;  // seconds
  };

  // ── optional tier filter ──────────────────────────────────────
  /** Single tier or list. Omit to match all tiers the platform serves. */
  tier?: TierLabel | TierLabel[];

  // ── optional semantic query ───────────────────────────────────
  /** Free text. Implementations embed locally; cosine becomes the third factor in
   *  the match formula. */
  semantic_text?: string;

  // ── optional provenance filter ────────────────────────────────
  /** Source-type filter for finer-grained selection within a tier. */
  source_type?: string | string[];

  // ── result controls ───────────────────────────────────────────
  limit?: number;          // default 10, max 100
  threshold?: number;      // min match score, default 0.05 per Meridian's threshold
  include_aspatial?: boolean;  // default false; when true, primitives with spatial:null
                                // are included in spatially-filtered queries with the
                                // spatial decay factor treated as 1.0
  include_projected?: boolean; // default false; when true, projected primitives
                                // (fidelity: "projected") are mixed into results

  // ── actor (required for permission-filtered platforms) ───────
  actor_id: string;
}

type TierLabel = "cognitive" | "temporal" | "spatial" | "agent";
```

Response:

```typescript
interface UscQueryResponse {
  hits: UscHit[];
  /** Total number of primitives that matched above threshold (before limit). */
  total: number;
  /** This platform's identifier (e.g. "contextvault", "cascade"). For fused results. */
  platform: string;
}

interface UscHit {
  primitive: UscPrimitive;

  /** The match score per the Meridian formula (§6.5). In [0, 1]. */
  match_score: number;

  /** Breakdown by factor. Null when a factor wasn't in the query. */
  scoring: {
    spatial: number | null;   // exp(-ds²/(2(σs²+rs²))), null if no spatial term
    temporal: number | null;  // exp(-dt²/(2(σt²+rt²))), null if no temporal term
    semantic: number | null;  // cosine similarity in [-1, 1], null if no semantic term
  };

  /** Distances reported for transparency. */
  distances: {
    spatial_m: number | null;
    temporal_s: number | null;
  };
}
```

### 6.2 Status codes

- `200` — query succeeded; `hits` MAY be empty if nothing matched above threshold
- `400` — malformed query (bad timestamp, negative radius, invalid tier label)
- `401` — auth missing/invalid
- `403` — auth valid but actor not authorized for the workspace
- `404` — workspace doesn't exist on this platform (federation: caller MAY treat as "platform has no data for this workspace; skip")
- `429` — rate-limited
- `500` — internal error
- `503` — platform unavailable (e.g. degraded backend)

### 6.3 `POST /api/usc/ingest` — primitive write-back (L3 MUST)

Optional; only platforms acting as ingestion targets implement this.

Request: `{ primitive: UscPrimitive }` or `{ primitives: UscPrimitive[] }` for bulk.
Response: `{ accepted: number, rejected: Array<{primitive_index, reason}>, conflicts: Array<{identifier, reason}> }`.

Conflict semantics: an `identifier` collision MUST return a conflict (don't silently overwrite). Re-ingestion of identical content (same identifier + content hash) MUST be idempotent (no-op, count as accepted).

### 6.4 `GET /api/usc/info` — capability declaration (L1 MUST)

Returns:

```typescript
interface UscPlatformInfo {
  /** Stable platform identifier. */
  platform: string;
  /** USC protocol version implemented. */
  protocol_version: string;
  /** Conformance level. */
  conformance_level: "L1" | "L2" | "L3";

  /** Which tiers this platform serves primitives in. */
  tiers: TierLabel[];

  /** Source types this platform emits, per tier. */
  source_types: Record<TierLabel, string[]>;

  /** Embedding capability. */
  embeddings: {
    model_id: string;
    dimensions: number;
    /** Tiers for which primitives may have embeddings. */
    tiers: TierLabel[];
  } | null;

  /** Whether this platform generates projected primitives. */
  supports_projection: boolean;

  /** Spatial capability. */
  spatial: {
    /** Whether the platform's primitives may carry non-null spatial coords. */
    supported: boolean;
    /** Frames the platform recognizes (workspace-scoped; may be empty). */
    declared_frames?: string[];
  };
}
```

This is the discovery endpoint. Federating platforms call it once on startup (or periodically) to learn what to expect.

### 6.5 The match formula

All platforms MUST implement the match score per Meridian's formula (USC whitepaper §4.2):

```
C(p, Q) = ⨏_spatial · ⨏_temporal · ⨏_semantic
```

Where:

```
⨏_spatial   = exp(-ds² / (2(σs² + rs²)))   when spatial term in query, else 1.0
⨏_temporal  = exp(-dt² / (2(σt² + rt²)))   when temporal term in query, else 1.0
⨏_semantic  = max(0, cos(eq, ep))           when semantic_text in query, else 1.0
            (negative cosines clamped to 0; we don't want anti-matches to score)
```

Distances:
- `ds` = Euclidean distance between `s_q` and primitive's `spatial.s` (in primitive's frame; cross-frame queries are FORBIDDEN in v1)
- `dt` = `|t_q - primitive.temporal.t|` in seconds
- `cos(eq, ep)` = dot product of L2-normalized vectors

The score is in `[0, 1]`. Implementations MUST NOT post-process to inflate scores. Threshold defaults to 0.05; below threshold, primitives are NOT returned.

Per the whitepaper, the key property of this formula is that it adds the primitive's own uncertainty to the query radius before computing decay. **Matches happen when the query overlaps the primitive's confidence region, not when point estimates coincide.** This is what makes USC robust against the fuzziness of real data — and why uncertainty MUST be honestly reported (§4.3, §4.4).

---

## 7. Federation contract

A federation-conformant platform (L2+) queries other USC platforms during reasoning and fuses results.

### 7.1 Registry

Each federating platform maintains a registry of remote platforms it knows about. Registration MAY be:

- Configured at deploy time (env vars, config file) — simplest
- Discovered at runtime via a directory service (FUTURE; not in v1)

Registry entries MUST include: `platform` identifier, base URL, auth credentials, and OPTIONAL `tiers` hint (skip federation calls for tiers the remote platform doesn't serve).

### 7.2 Fanout pattern

When a query arrives, the federating platform:

1. Calls its local USC query implementation (its own native store)
2. For each remote platform whose declared tiers intersect the query's tier filter (or all platforms if tier omitted): in parallel, calls `POST {remote}/api/usc/query` with the same body + appropriate auth headers
3. Collects all responses
4. Fuses results per §7.4

Platforms MUST run fanout in parallel (not serially). Total query latency SHOULD be bounded by `max(local_latency, max(remote_latencies)) + fusion_overhead`. Individual platforms that don't respond in time SHOULD be dropped from the result with a warning, NOT cause the whole query to fail.

### 7.3 Auth header convention

- `Authorization: Bearer <token>` — credential issued by the remote platform to the federating platform. Each remote may issue its own; the federating platform stores them per-remote.
- `X-Org-Id: <workspace_id>` — MUST be forwarded from the originating request. Cross-workspace federation is FORBIDDEN — the workspace boundary is sacred.
- `X-USC-Caller: <calling_platform_id>` — the federating platform identifies itself. Used for audit + rate limiting.

### 7.4 Fusion

When multiple platforms return hits, the fusing platform:

1. **De-duplicates by `(workspace_id, identifier)`.** Two platforms returning the same logical primitive (e.g. via derivation_chain crossover) MUST be collapsed. Keep the highest match_score.
2. **Ranks by match_score.** Honor per-platform threshold filtering (already applied remotely); ranking is global.
3. **Aggregates confidence per the whitepaper §4.3** when synthesizing an answer from multiple primitives:
   ```
   C_answer = (Π C(p_i, Q))^(1/n)   geometric mean across n contributing primitives
   ```
4. **Mixes tiers transparently.** A user query that returns hits from cognitive + temporal primitives MUST show both in the result; the consuming surface decides how to present them.

### 7.5 Embedding dimensionality mismatch

When the query has `semantic_text` and remote platforms declare different embedding dimensions:
- The fusing platform SHOULD embed once per remote (using each remote's declared model) when possible
- If unable, the fusing platform MAY embed once locally and send the same vector to all remotes; remotes with dimension mismatch MUST return `400` with `reason: "embedding_dimension_mismatch"` rather than silently producing meaningless scores
- The fusion layer MAY use the platform's own match_score directly without re-scoring (each platform is responsible for its own semantic quality)

---

## 8. Multi-tenancy

This is the most security-critical part of the spec. Errors here cause cross-tenant data leaks. Implementations MUST treat these as hard invariants enforced at multiple layers.

### 8.1 Workspace scope

- Every USC primitive MUST have `workspace_id`. There is no global / cross-workspace tier.
- `workspace_id` is opaque to the protocol — it's a stable string. Format is implementation-defined.
- Every query MUST carry `X-Org-Id`. Queries without it MUST return `400`.
- Every primitive returned by `/api/usc/query` MUST have `workspace_id` matching the request's `X-Org-Id`. Implementations MUST assert this at the response boundary; mismatches MUST throw before the response is sent.
- Federation calls MUST forward `X-Org-Id` unchanged. A federating platform MUST NOT remap workspaces across remotes.

### 8.2 Per-workspace coordinate frames

- `spatial.frame` is workspace-scoped (§4.3). Frame names MAY repeat across workspaces; they refer to different frames.
- Cross-workspace spatial queries are FORBIDDEN.
- Cross-frame spatial queries within a workspace are FORBIDDEN in v1 (require explicit frame in the query; primitives in other frames don't match). Frame interoperability is a v2 feature.

### 8.3 Actor authorization

- `actor_id` in the query is the principal whose permissions are checked.
- Each platform decides its own permission model. The spec doesn't define how permissions work — only that the platform MUST apply them and NOT return primitives the actor can't read.
- Federation does NOT propagate actor identity transitively. Each remote platform applies its own permission check against the forwarded `actor_id`. If the actor has different access across platforms, that's reflected in each platform's filtered results.

---

## 9. Provenance + derivation

### 9.1 Provenance schema

```typescript
interface UscProvenance {
  /** What kind of source produced this primitive. Free-form string; convention:
   *  snake_case identifying the source type. Examples below. */
  source_type: string;

  /** Stable URL or identifier to the original source. MUST be present when known. */
  source_uri: string;

  /** Derivation chain — primitives this primitive was derived from. See §9.3. */
  derivation_chain?: Array<{
    primitive_identifier: string;
    /** Platform that issued the parent primitive (for cross-platform chains). */
    platform?: string;
    /** Relationship to the parent. Convention: "informed-by" | "supersedes" |
     *  "derived-from" | "cites" | "summary-of". */
    relation: string;
  }>;

  /** Quality assertion about the source. */
  fidelity: "high" | "medium" | "low" | "projected";

  /** When this primitive was created in the issuing platform's store. */
  captured_at: string;  // ISO 8601 UTC

  /** Which actor (typically an agent or operator) captured this primitive. */
  captured_by: string;
}
```

### 9.2 Source type conventions

Source types are platform-specific but SHOULD follow conventions for interoperability:

| `source_type` value | Meaning | Typical tier |
|---|---|---|
| `manual_upload` | Human-uploaded via UI | cognitive |
| `agent_write` | Agent/operator created via API | agent (or cognitive) |
| `slack_message`, `slack_decision` | Captured from Slack | cognitive |
| `email`, `email_contract` | Captured from email | cognitive |
| `drive_doc`, `notion_page` | Captured from a doc store | cognitive |
| `zoom_call`, `gong_call` | Captured from a call platform | cognitive |
| `cascade_event` | Cascade simulation event | temporal |
| `cascade_trajectory_snapshot` | Derived Cascade simulation state at a time | temporal |
| `rss_article`, `news_feed` | Raw external feed item | temporal |
| `splunk_event`, `log_event` | Operational telemetry | temporal |
| `splat_region`, `splat_capture` | Spatial Memory primitive | spatial |
| `sensor_reading`, `iot_telemetry` | IoT / sensor data | spatial or temporal |
| `legacy` | Synthesized from pre-USC data (backfill) | any |

Platforms MAY define additional source_types. They MUST declare them in `/api/usc/info`.

### 9.3 Derivation chains

A primitive derived from another (e.g. a Slack decision summary derived from the original thread) MUST list its parent in `derivation_chain`. Rules:

- Maximum chain depth: **3 hops** in v1. Beyond that, use edges (§9.4) rather than chains.
- The IMMEDIATE parent MUST be present. Deeper ancestry is OPTIONAL.
- Cross-platform parents are SUPPORTED — a CV cognitive primitive may have a `platform: "cascade"` parent, indicating it was informed by a Cascade temporal event.

### 9.4 Edges (relationships beyond derivation)

Primitives MAY have explicit typed edges to other primitives (within the same workspace). The protocol doesn't define edge storage — that's per-platform — but federated edge queries are a v2 feature.

For v1, edges that cross platforms (e.g. a CV cognitive primitive `cites` a Cascade temporal primitive) MUST be expressed by including the cross-platform reference in `derivation_chain` with `relation: "cites"`. This keeps edges representable across federation without a separate cross-platform edge service.

---

## 10. Versioning + extensions

### 10.1 Protocol version

The USC protocol uses semantic versioning: MAJOR.MINOR.PATCH.

- **MAJOR** increments for breaking changes (field removals, type changes, behavioral changes that break existing implementations)
- **MINOR** increments for additive non-breaking changes (new optional fields, new endpoints, new conformance levels)
- **PATCH** increments for clarifications, doc fixes, no behavioral changes

Implementations MUST declare the version they conform to via `/api/usc/info`. Federating platforms MUST gracefully handle remotes at older minor/patch versions; remotes at older MAJOR versions SHOULD be treated as non-conformant.

### 10.2 Extensions

Platforms MAY add extension fields to USC primitives in the `payload` field. They MUST NOT add top-level fields not defined in this spec — adding fields outside `payload` MUST cause federating consumers to reject the primitive with a version mismatch.

If an extension is broadly useful (multiple platforms want it), it SHOULD be proposed as a MINOR version addition rather than living in `payload` indefinitely.

### 10.3 Deprecation policy

Fields marked OPTIONAL in v1 MAY become REQUIRED in v2+ with at least 6 months notice. Fields marked REQUIRED in v1 will not be removed before v3.

---

## 11. Conformance test suite

Every implementation SHOULD ship a conformance test that exercises:

### 11.1 Identity + shape

- Round-trip: ingest a primitive (if L3) → query for it → assert all required fields present, all types correct
- Identifier uniqueness: re-ingesting the same primitive MUST be idempotent
- Workspace partition: a primitive ingested into workspace A MUST NOT appear in a query against workspace B

### 11.2 Multi-tenancy safety (CRITICAL)

- Query with missing `X-Org-Id` MUST return 400
- Query for workspace A MUST NOT return primitives from workspace B even if the primitive has matching content
- Result-boundary assertion: every returned primitive's `workspace_id` MUST match the requested workspace (implementations MUST assert this; tests MUST verify the assertion fires by constructing a corrupted store and confirming the check trips)

### 11.3 Match formula correctness

- Spatial query at center of primitive's region: score ≈ 1.0
- Spatial query at distance 10× σs from primitive: score ≈ 0
- Temporal query at primitive's t: score ≈ 1.0
- Temporal query at distance 10× σt: score ≈ 0
- Semantic query identical to primitive's content: score ≈ 1.0
- Multi-factor query (spatial + temporal + semantic): score = product of factors (within float tolerance)

### 11.4 Federation (L2+)

- Federation call returns within timeout
- Federation result fusion handles dimension mismatches per §7.5
- Workspace header forwarded unchanged across federation
- Auth header per remote (not the originating user's)

### 11.5 Projection (if `supports_projection: true`)

- Projected primitives carry `fidelity: "projected"`
- Projected primitives MUST be excluded from default queries (include_projected: false)
- Projected primitives MUST carry derivation_chain identifying the observations they were projected from

---

## 12. The world model in operation

When all this is wired:

1. A user asks an Operator: *"What's our exposure if the Q3 supply chain disruption we modeled actually happens?"*
2. The Operator decomposes:
   - Temporal: "the Q3 supply chain disruption we modeled" → query Cascade for the projected temporal primitives
   - Cognitive: "our exposure" → query CV for cognitive primitives about supply chain dependencies, customer concentration, mitigation playbooks
   - Spatial (when Spatial Memory ships): "facilities affected" → query Spatial Memory for facility splats in affected regions
3. Each platform returns USC primitives. The fusing layer ranks + de-duplicates + aggregates confidence.
4. The Operator synthesizes the answer, citing all primitives, with explicit confidence intervals.

This is the world model. Not one giant system. Not three databases with an integration layer. A protocol that N platforms conform to, composing into queries no single platform could answer alone.

This spec is the contract. Implement it, conform, federate. The world model emerges.

---

## Appendix A: Reference implementation map

The Context Vault (`/root/filetesting/proto/`) is the reference implementation of v1.0.0.

| Spec section | CV reference |
|---|---|
| §4 USC primitive | `proto/src/storage/types.ts` `UscPrimitive` (in PLAN, landing in Phase 1) |
| §6.1 Query interface | `proto/src/routes/usc.ts` `POST /usc/query` (Phase 3) |
| §6.4 Info endpoint | `proto/src/routes/usc.ts` `GET /usc/info` (Phase 3) |
| §6.5 Match formula | `proto/src/storage/mongo/usc_query.ts` (Phase 3) |
| §7 Federation | `proto/src/storage/federation/` (Phase 6) |
| §8 Multi-tenancy | `proto/src/storage/mongo/safety.ts` (already shipped) |
| §11 Conformance tests | `proto/scripts/usc-conformance.ts` (Phase 3) |

## Appendix B: Cascade conformance plan

Cascade implements L2 conformance via these changes in `/root/cascade/`:

- New endpoint `POST /api/usc/query` (handler in Python; translates UscQuery → internal event + trajectory queries)
- New endpoint `GET /api/usc/info` (returns `{platform: "cascade", protocol_version: "1.0.0", conformance_level: "L2", tiers: ["temporal"], embeddings: null (v1), supports_projection: true, ...}`)
- Cascade's existing event model maps to UscPrimitive: `tier: "temporal"`, `temporal: {t: event_time, σt: event_duration}`, `provenance: {source_type: "cascade_event", source_uri: ".../events/{guid}", derivation_chain: [{source_uri: rss_article_url}], fidelity: "high"}`
- Cascade's projected primitives (Monte Carlo runs) carry `fidelity: "projected"` and `derivation_chain` listing the events that fed the projection

See `PLAN_usc_as_cv_substrate.md` Phase 6 for the work split between CV-side + Cascade-side.

## Appendix C: Future platform onboarding

When a new platform (Spatial Memory, a vertical surface, a new agent runtime) wants to join the world model:

1. Read this spec
2. Decide conformance level (L1, L2, or L3)
3. Implement the relevant endpoints
4. Run the conformance test suite (§11)
5. Register with each federating platform (CV today; the federation directory in v2)
6. Cross-platform queries Just Work

No code change required in any other platform. That's the whole point.

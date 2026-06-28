// USC cross-tier query for the Mongo backend. Implements the Meridian match
// formula per SPEC §6.5: C(p, Q) = ⨏_spatial · ⨏_temporal · ⨏_semantic.
//
// Strategy:
//   1. Pre-filter candidates by workspace_id + tier + temporal-window-in-Mongo.
//      The compound index ws_usc_tier_time supports this efficiently.
//   2. Hydrate the rest (USC fields, name) in the same query.
//   3. Compute spatial decay + semantic cosine in Node (small candidate sets
//      from prefiltering; matches today's hybrid search pattern).
//   4. Permission-filter via storage.can() per primitive.
//   5. Sort + threshold + limit.
//
// Spatial indexes (2dsphere on usc.spatial.s) are deferred to Phase 3.1 once
// real spatial-bearing data exists. Today's primitives are all spatial=null;
// the cognitive-tier scoring path is exercised by the smoke.

import type { Collection, Document, Filter } from "mongodb";
import type { MongoStorageProvider } from "./provider.js";
import type { UscQuery, UscHit } from "contextvault-daemon/storage/types";
import { ensureWorkspaceAll } from "./safety.js";
import { cosine } from "contextvault-daemon/embed/types";
import { makeEmbedProvider } from "contextvault-daemon/embed/factory";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const DEFAULT_THRESHOLD = 0.05;

interface CandidateRow {
  workspace_id: string;
  uri: string;
  embedding: number[] | null;
  usc: {
    spatial: { s: [number, number, number]; frame: string; σs: number } | null;
    temporal: { t: string; σt: number };
    provenance: {
      source_type: string;
      source_uri: string;
      fidelity: "high" | "medium" | "low" | "projected";
      captured_at?: string;
      captured_by?: string;
    };
    tier: "cognitive" | "temporal" | "spatial" | "agent";
  };
  // hydrated from artifacts via $lookup
  name?: string;
}

export async function uscQueryMongo(
  provider: MongoStorageProvider,
  versions: Collection<Document>,
  workspaceId: string,
  q: UscQuery,
): Promise<UscHit[]> {
  const limit = Math.max(1, Math.min(q.limit ?? DEFAULT_LIMIT, MAX_LIMIT));
  const threshold = q.threshold ?? DEFAULT_THRESHOLD;

  // ── 1. Build pre-filter ──────────────────────────────────────────────
  const tiers = q.tier ? (Array.isArray(q.tier) ? q.tier : [q.tier]) : null;
  const filter: Filter<Document> = {
    workspace_id: workspaceId,
    usc: { $ne: null },
  };
  if (tiers) filter["usc.tier"] = { $in: tiers };
  if (q.source_type) {
    const sts = Array.isArray(q.source_type) ? q.source_type : [q.source_type];
    filter["usc.provenance.source_type"] = { $in: sts };
  }
  if (!(q.include_projected ?? false)) {
    filter["usc.provenance.fidelity"] = { $ne: "projected" };
  }
  // Temporal pre-filter: only candidates within the query window ± their σt.
  // Conservative bound: use 6σ (~99.7% confidence interval) of the query radius.
  if (q.temporal) {
    const t_q = new Date(q.temporal.t_q).getTime();
    const r_t_ms = q.temporal.r_t * 1000 * 6;
    filter["usc.temporal.t"] = {
      $gte: new Date(t_q - r_t_ms).toISOString(),
      $lte: new Date(t_q + r_t_ms).toISOString(),
    };
  }

  // ── 2. Pull candidates + hydrate name ────────────────────────────────
  // Cap pre-fetch at 5000 to bound memory; refine later if a single workspace
  // grows past this routinely (then add additional pre-filters or use sample()).
  const PREFETCH_CAP = 5000;
  const candidates = (await versions
    .aggregate([
      { $match: filter },
      {
        $lookup: {
          from: "artifacts",
          let: { uri: "$uri" },
          pipeline: [
            { $match: { $expr: { $and: [
              { $eq: ["$workspace_id", workspaceId] },
              { $eq: ["$uri", "$$uri"] },
            ] } } },
            { $project: { _id: 0, name: 1, deleted_at: 1 } },
          ],
          as: "art",
        },
      },
      // Drop soft-deleted
      { $match: { "art.0.deleted_at": null } },
      { $project: { _id: 0, workspace_id: 1, uri: 1, embedding: 1, usc: 1, name: { $arrayElemAt: ["$art.name", 0] } } },
      { $limit: PREFETCH_CAP },
    ])
    .toArray()) as unknown as CandidateRow[];

  ensureWorkspaceAll(workspaceId, candidates, "uscQuery:candidates");

  if (candidates.length === 0) return [];

  // ── 3. Embed query text (once) if needed ─────────────────────────────
  let queryEmbedding: number[] | null = null;
  if (q.semantic_text) {
    const embedder = makeEmbedProvider();
    [queryEmbedding] = await embedder.embed([q.semantic_text], "query");
  }

  // ── 4. Score each candidate per Meridian's formula ───────────────────
  const includeAspatial = q.include_aspatial ?? false;
  const scored: Array<{ row: CandidateRow; hit: UscHit }> = [];
  for (const row of candidates) {
    let spatialFactor: number | null = null;
    let temporalFactor: number | null = null;
    let semanticFactor: number | null = null;
    let ds_m: number | null = null;
    let dt_s: number | null = null;

    if (q.spatial) {
      if (!row.usc.spatial) {
        if (!includeAspatial) continue;   // null-spatial primitives excluded by default
        spatialFactor = 1.0;              // included aspatial: don't penalize
      } else {
        ds_m = spatialDistanceMeters(q.spatial.s_q, row.usc.spatial.s, row.usc.spatial.frame);
        const sigma2 = row.usc.spatial.σs * row.usc.spatial.σs + q.spatial.r_s * q.spatial.r_s;
        spatialFactor = Math.exp(-(ds_m * ds_m) / (2 * sigma2));
      }
    }

    if (q.temporal) {
      const t_q = new Date(q.temporal.t_q).getTime();
      const t_p = new Date(row.usc.temporal.t).getTime();
      dt_s = Math.abs(t_q - t_p) / 1000;
      const sigma2 = row.usc.temporal.σt * row.usc.temporal.σt + q.temporal.r_t * q.temporal.r_t;
      temporalFactor = Math.exp(-(dt_s * dt_s) / (2 * sigma2));
    }

    if (q.semantic_text) {
      if (!row.embedding || !queryEmbedding) {
        semanticFactor = 0;     // can't score without an embedding pair
      } else {
        const cos = cosine(queryEmbedding, row.embedding);
        semanticFactor = Math.max(0, cos);   // clamp anti-matches to 0 per SPEC §6.5
      }
    }

    const match_score =
      (spatialFactor ?? 1.0) *
      (temporalFactor ?? 1.0) *
      (semanticFactor ?? 1.0);

    if (match_score < threshold) continue;

    // Permission filter — drop primitives the actor can't read.
    const dec = await provider.can(workspaceId, q.actorId, row.uri, "read");
    if (!dec.allowed) continue;

    scored.push({
      row,
      hit: {
        primitive: {
          workspace_id: row.workspace_id,
          uri: row.uri,
          name: row.name ?? row.uri,
          tier: row.usc.tier,
          temporal: row.usc.temporal,
          spatial: row.usc.spatial,
          provenance: row.usc.provenance,
        },
        match_score,
        scoring: { spatial: spatialFactor, temporal: temporalFactor, semantic: semanticFactor },
        distances: { spatial_m: ds_m, temporal_s: dt_s },
      },
    });
  }

  // ── 5. Sort + limit ──────────────────────────────────────────────────
  scored.sort((a, b) => b.hit.match_score - a.hit.match_score);
  return scored.slice(0, limit).map((s) => s.hit);
}

const EARTH_RADIUS_M = 6_371_000;

function euclidean(a: [number, number, number], b: [number, number, number]): number {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function isGeographicFrame(frame: string): boolean {
  const f = (frame || "").toLowerCase();
  return f === "wgs84" || f === "geographic" || f === "epsg:4326";
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Distance in METERS between two USC position vectors.
 *
 * For geographic frames the vector is [lat_deg, lng_deg, alt_m]. Treating that
 * as a Euclidean vector compares degrees against meters (σs / r_s are meters),
 * which collapses every spatial factor toward 1.0 and makes spatial ranking
 * meaningless. Use great-circle distance + altitude delta instead. Non-geographic
 * frames (campus / logical) are already metric → plain Euclidean.
 */
export function spatialDistanceMeters(
  a: [number, number, number],
  b: [number, number, number],
  frame: string,
): number {
  if (isGeographicFrame(frame)) {
    const horiz = haversineMeters(a[0], a[1], b[0], b[1]);
    const dz = (a[2] ?? 0) - (b[2] ?? 0); // altitude already in meters
    return Math.sqrt(horiz * horiz + dz * dz);
  }
  return euclidean(a, b);
}

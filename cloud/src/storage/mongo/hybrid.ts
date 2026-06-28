// Hybrid retrieval for the Mongo path.
//
// Two independent ranking lanes run in parallel:
//
//   1. KEYWORD lane — Mongo $text BM25 over (name, headline, first_paragraph,
//      text_extract) with field weights matching today's SQLite FTS5 path.
//      Returns up to TOP_PER_LANE candidates ordered by textScore.
//
//   2. VECTOR lane — Mongo find() over versions filtered by workspace_id +
//      embedding!=null, fetching {uri, embedding}. Cosine similarity against
//      the query embedding is computed IN-PROCESS, then sorted.
//
//      Why in-process and not Atlas Vector Search? See PLAN doc — Atlas
//      Vector Search has a tier-quota that's exhausted on the shared cluster.
//      For workspaces under ~100k artifacts the linear cosine scan is sub-
//      100ms. Swap-in is a one-class change behind this module if a workspace
//      ever grows past that threshold (Qdrant or hnswlib-node).
//
// Fusion: Reciprocal Rank Fusion (k=60 — the well-tuned default).
//
// Permission filter: AFTER fusion, BEFORE return. Caller's actorId is passed
// to provider.can() per result. Drops + back-fills from the tail until either
// the result limit is reached or candidates are exhausted.

import type { Collection, Document } from "mongodb";
import type { MongoStorageProvider } from "./provider.js";
import type { SearchOpts, SearchHit } from "contextvault-daemon/storage/types";
import { UnsupportedModeError } from "contextvault-daemon/storage/types";
import { cosine } from "contextvault-daemon/embed/types";
import { makeEmbedProvider } from "contextvault-daemon/embed/factory";
import { ensureWorkspaceAll } from "./safety.js";
import { parseUri } from "contextvault-daemon/types";

const TOP_PER_LANE = 50;
const RRF_K = 60;

interface VersionRow {
  workspace_id: string;
  uri: string;
  embedding?: number[] | null;
}

interface KeywordRow {
  workspace_id: string;
  uri: string;
  score: number;
}

export async function hybridSearch(
  provider: MongoStorageProvider,
  versions: Collection<Document>,
  _artifacts: Collection<Document>,
  workspaceId: string,
  opts: SearchOpts,
): Promise<SearchHit[]> {
  const mode = opts.mode ?? "hybrid";
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));

  if (mode === "keyword") {
    const kw = await runKeyword(versions, workspaceId, opts);
    return finalize(provider, workspaceId, opts.actorId, kw.map((r) => r.uri), kw, [], limit);
  }
  if (mode === "vector") {
    const vec = await runVector(versions, workspaceId, opts);
    return finalize(provider, workspaceId, opts.actorId, vec.map((r) => r.uri), [], vec, limit);
  }
  if (mode === "hybrid") {
    const [kw, vec] = await Promise.all([
      runKeyword(versions, workspaceId, opts),
      runVector(versions, workspaceId, opts),
    ]);
    const fused = rrfFuse(kw, vec);
    return finalize(provider, workspaceId, opts.actorId, fused, kw, vec, limit);
  }
  throw new UnsupportedModeError(mode, "MongoStorageProvider");
}

async function runKeyword(
  versions: Collection<Document>,
  workspaceId: string,
  opts: SearchOpts,
): Promise<KeywordRow[]> {
  // Mongo $text — built-in BM25. Combined with the text index created in
  // provider.init() with weights headline=3 / first_paragraph=2 / text_extract=1.
  // $meta: textScore can only be referenced in same-stage projection/sort, so
  // we use the simpler find() form which is well-supported across drivers.
  const filter: Record<string, unknown> = {
    workspace_id: workspaceId,
    $text: { $search: opts.query },
  };
  if (opts.doc_kind) filter.doc_kind = opts.doc_kind;
  if (opts.dept) filter.uri = { $regex: `^ctx://${escapeRegex(workspaceId)}/${escapeRegex(opts.dept)}/` };

  const docs = (await versions
    .find(filter, { projection: { _id: 0, workspace_id: 1, uri: 1, version: 1, score: { $meta: "textScore" } } })
    .sort({ score: { $meta: "textScore" } })
    .limit(TOP_PER_LANE * 3) // overshoot — group keeps latest version per URI
    .toArray()) as unknown as Array<{ workspace_id: string; uri: string; version: number; score: number }>;
  ensureWorkspaceAll(workspaceId, docs, "hybrid:keyword");

  // Latest-version-per-URI dedup (preserving first occurrence == highest score)
  const seen = new Set<string>();
  const out: KeywordRow[] = [];
  for (const d of docs) {
    if (seen.has(d.uri)) continue;
    seen.add(d.uri);
    out.push({ workspace_id: d.workspace_id, uri: d.uri, score: d.score });
    if (out.length >= TOP_PER_LANE) break;
  }
  return out;
}

interface VectorRow extends KeywordRow {}

async function runVector(
  versions: Collection<Document>,
  workspaceId: string,
  opts: SearchOpts,
): Promise<VectorRow[]> {
  const embedder = makeEmbedProvider();
  const [queryEmb] = await embedder.embed([opts.query], "query");

  // Atlas $vectorSearch when enabled (RCOM_VECTOR_BACKEND=atlas) — needed once a
  // workspace grows past the in-process linear-scan budget. Falls back to the
  // in-process scan on ANY error (index not built yet, $vectorSearch unsupported
  // on the tier, etc.), so it's safe to flip on before the index finishes
  // building. Default stays in-process.
  if ((process.env.RCOM_VECTOR_BACKEND ?? "inprocess").toLowerCase() === "atlas") {
    try {
      return await runVectorAtlas(versions, workspaceId, opts, queryEmb);
    } catch (e) {
      console.warn(
        `[hybrid] Atlas $vectorSearch failed, falling back to in-process: ${(e as Error).message?.slice(0, 160)}`,
      );
    }
  }
  return runVectorInProcess(versions, workspaceId, opts, queryEmb);
}

// Atlas Vector Search lane. The index ("vector_index" by default) must declare
// `embedding` as a vector field and workspace_id + doc_kind as filter fields.
// $vectorSearch can't filter by uri-prefix (no regex), so the `dept` constraint
// is applied as a post-filter over an over-fetched candidate set.
async function runVectorAtlas(
  versions: Collection<Document>,
  workspaceId: string,
  opts: SearchOpts,
  queryEmb: number[],
): Promise<VectorRow[]> {
  const indexName = process.env.RCOM_VECTOR_INDEX ?? "vector_index";
  const overfetch = opts.dept ? 4 : 1; // dept is post-filtered below
  const want = TOP_PER_LANE * overfetch;

  const filter: Record<string, unknown> = { workspace_id: workspaceId };
  if (opts.doc_kind) filter.doc_kind = opts.doc_kind;

  const rows = (await versions
    .aggregate([
      {
        $vectorSearch: {
          index: indexName,
          path: "embedding",
          queryVector: queryEmb,
          numCandidates: Math.max(100, want * 10),
          limit: want,
          filter,
        },
      },
      { $project: { _id: 0, workspace_id: 1, uri: 1, score: { $meta: "vectorSearchScore" } } },
    ])
    .toArray()) as unknown as Array<{ workspace_id: string; uri: string; score: number }>;
  ensureWorkspaceAll(workspaceId, rows, "hybrid:vector:atlas");

  const deptPrefix = opts.dept ? `ctx://${workspaceId}/${opts.dept}/` : null;
  const seen = new Set<string>();
  const out: VectorRow[] = [];
  for (const r of rows) {
    if (deptPrefix && !r.uri.startsWith(deptPrefix)) continue;
    if (seen.has(r.uri)) continue; // results are score-desc, so first per uri wins
    seen.add(r.uri);
    out.push({ workspace_id: r.workspace_id, uri: r.uri, score: r.score });
    if (out.length >= TOP_PER_LANE) break;
  }
  return out;
}

async function runVectorInProcess(
  versions: Collection<Document>,
  workspaceId: string,
  opts: SearchOpts,
  queryEmb: number[],
): Promise<VectorRow[]> {
  // Pull every embedded version in the workspace. For workspaces up to
  // ~100k artifacts (each ~6KB in 768-dim float64) this is ~600MB transferred
  // — fine on local socket, slow over WAN. Mitigations for scale: project
  // only {uri, embedding}, use compressed BSON, swap in Qdrant.
  const filter: Record<string, unknown> = {
    workspace_id: workspaceId,
    embedding: { $exists: true, $ne: null },
  };
  if (opts.doc_kind) filter.doc_kind = opts.doc_kind;
  if (opts.dept) filter.uri = { $regex: `^ctx://${escapeRegex(workspaceId)}/${escapeRegex(opts.dept)}/` };

  const rows = (await versions
    .find(filter, { projection: { _id: 0, workspace_id: 1, uri: 1, embedding: 1, version: 1 } })
    .sort({ uri: 1, version: -1 })
    .toArray()) as unknown as VersionRow[];
  ensureWorkspaceAll(workspaceId, rows, "hybrid:vector");

  // Keep only the LATEST version per URI
  const seen = new Set<string>();
  const latest: VersionRow[] = [];
  for (const r of rows) {
    if (seen.has(r.uri)) continue;
    seen.add(r.uri);
    latest.push(r);
  }

  // Score
  const scored: VectorRow[] = [];
  for (const r of latest) {
    if (!r.embedding || r.embedding.length !== queryEmb.length) continue;
    scored.push({
      workspace_id: r.workspace_id,
      uri: r.uri,
      score: cosine(queryEmb, r.embedding),
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, TOP_PER_LANE);
}

function rrfFuse(kw: KeywordRow[], vec: VectorRow[]): string[] {
  const scores = new Map<string, number>();
  kw.forEach((r, rank) => {
    scores.set(r.uri, (scores.get(r.uri) ?? 0) + 1 / (RRF_K + rank + 1));
  });
  vec.forEach((r, rank) => {
    scores.set(r.uri, (scores.get(r.uri) ?? 0) + 1 / (RRF_K + rank + 1));
  });
  return [...scores.entries()].sort(([, a], [, b]) => b - a).map(([uri]) => uri);
}

async function finalize(
  provider: MongoStorageProvider,
  workspaceId: string,
  actorId: string,
  rankedUris: string[],
  kwSource: KeywordRow[],
  vecSource: VectorRow[],
  limit: number,
): Promise<SearchHit[]> {
  if (rankedUris.length === 0) return [];

  // Hydrate hit metadata (single round-trip)
  const hydrated = await provider.hydrateHits(workspaceId, rankedUris);

  // Compute origin lanes for matched_in display
  const kwSet = new Set(kwSource.map((r) => r.uri));
  const vecSet = new Set(vecSource.map((r) => r.uri));

  const out: SearchHit[] = [];
  for (const uri of rankedUris) {
    if (out.length >= limit) break;
    const okRes = await provider.can(workspaceId, actorId, uri, "read");
    if (!okRes.allowed) continue;
    const h = hydrated.get(uri);
    if (!h) continue;
    const matched: string[] = [];
    if (kwSet.has(uri)) matched.push("keyword");
    if (vecSet.has(uri)) matched.push("vector");
    out.push({
      uri,
      name: h.name,
      snippet: (h.first_paragraph || h.headline || h.name).slice(0, 200),
      score: 1.0, // RRF score isn't meaningful as a 0-1 quality measure; collapse to "rank order is the signal"
      matched_in: matched.length ? matched : ["keyword"],
      doc_kind: h.doc_kind,
    });
  }
  return out;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Silence unused-import warnings in non-strict tsc — these are used by the JSDoc above.
void parseUri;

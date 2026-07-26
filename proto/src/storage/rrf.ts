// Reciprocal Rank Fusion — backend-agnostic ranking-lane fusion.
//
// Extracted so both storage backends can share one fusion rule: the SQLite
// provider uses it directly; the cloud plugin's Mongo hybrid.ts carries its own
// copy today and should converge on this module.
//
// RRF(d) = Σ_lanes 1 / (k + rank_lane(d)), rank is 1-based, k=60 (the standard
// constant from Cormack et al. — dampens the head so one lane can't dominate).
// A document missing from a lane simply contributes nothing for that lane.

export const RRF_K = 60;

/**
 * Fuse ranked lanes of document keys into a single RRF-scored ordering.
 * Input lanes are ordered best-first. Returns [key, score] pairs sorted
 * best-first. Scores are in (0, lanes.length / (k + 1)] — already comparable
 * across queries, and normalized enough for SearchHit.score.
 */
export function rrfFuse(lanes: string[][], k: number = RRF_K): Array<[string, number]> {
  const scores = new Map<string, number>();
  for (const lane of lanes) {
    lane.forEach((key, idx) => {
      scores.set(key, (scores.get(key) ?? 0) + 1 / (k + idx + 1));
    });
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]);
}

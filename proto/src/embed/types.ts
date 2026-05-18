// Embedding provider interface — pluggable embedding backends.
//
// All vectors are 768-dim L2-normalized (matches Nomic v1.5; other backends
// must project/normalize to this shape or callers' cosine math breaks).
//
// Asymmetric prompts: Nomic requires "search_document: " prefix on documents
// being indexed and "search_query: " on queries. The provider handles this
// internally; callers pass plain text.

export type EmbedKind = "document" | "query";

export interface EmbedProvider {
  /** Stable identifier for cache-busting if the model changes. */
  readonly model_id: string;
  /** 768 for Nomic v1.5. */
  readonly dimensions: number;
  /** Embed a batch of texts. */
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
}

/** Cosine similarity between two L2-normalized vectors (just a dot product). */
export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error(`vector length mismatch: ${a.length} vs ${b.length}`);
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** L2 normalize a vector in place. */
export function l2Normalize(v: number[]): number[] {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n);
  if (n === 0) return v;
  for (let i = 0; i < v.length; i++) v[i] = v[i] / n;
  return v;
}

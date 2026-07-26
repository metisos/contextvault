// TestEmbedProvider — deterministic, model-free embeddings for CI and smoke
// tests (EMBED_BACKEND=test). NOT semantic: vectors are a hashed bag-of-words,
// so texts sharing tokens get high cosine and disjoint texts get ~0. That's
// exactly enough to assert "the vector lane ranks the token-overlapping doc
// first" without downloading the Nomic weights.

import type { EmbedKind, EmbedProvider } from "./types.js";
import { l2Normalize } from "./types.js";

const DIM = 768;

// FNV-1a — stable across platforms, no crypto dependency needed for tests.
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class TestEmbedProvider implements EmbedProvider {
  readonly model_id = "test-hash-v1";
  readonly dimensions = DIM;

  async embed(texts: string[], _kind: EmbedKind): Promise<number[][]> {
    return texts.map((t) => {
      const v = new Array<number>(DIM).fill(0);
      const tokens = t
        .toLowerCase()
        // Strip the asymmetric prefixes if a caller passed them explicitly —
        // test vectors are symmetric by design.
        .replace(/^search_(document|query):\s*/, "")
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 1);
      for (const tok of tokens) {
        v[fnv1a(tok) % DIM] += 1;
      }
      return l2Normalize(v);
    });
  }
}

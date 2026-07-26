// Factory — picks an EmbedProvider implementation from env.
//
// EMBED_BACKEND env values:
//   nomic   (default) — local Nomic v1.5 via @xenova/transformers
//   openai  (future)  — text-embedding-3-small projected to 768d
//   gemini  (future)  — embedding-001 native 768d
//   test              — deterministic hash vectors; CI/smoke only, no model
//   noop              — null-embedder for tests; embeds nothing

import type { EmbedProvider } from "./types.js";
import { NomicEmbedProvider } from "./nomic.js";
import { TestEmbedProvider } from "./test.js";

let cached: EmbedProvider | null = null;

export function makeEmbedProvider(): EmbedProvider {
  if (cached) return cached;
  const kind = process.env.EMBED_BACKEND ?? "nomic";
  switch (kind) {
    case "nomic":
      cached = new NomicEmbedProvider();
      return cached;
    case "test":
      cached = new TestEmbedProvider();
      return cached;
    case "noop":
      cached = new NoopEmbedProvider();
      return cached;
    default:
      throw new Error(`unknown EMBED_BACKEND: ${kind}`);
  }
}

/** For tests / when embedding is disabled. Returns zero vectors. */
class NoopEmbedProvider implements EmbedProvider {
  readonly model_id = "noop";
  readonly dimensions = 768;
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(() => new Array(768).fill(0));
  }
}

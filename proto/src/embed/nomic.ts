// NomicEmbedProvider — local-process embedding via @xenova/transformers.
//
// Model: nomic-ai/nomic-embed-text-v1.5
// Dim:   768 (L2-normalized)
// Notes:
//   - First call lazy-loads the ONNX weights (~250MB). Subsequent calls are fast.
//   - Asymmetric prompts (Nomic convention):
//       "search_document: <text>" for documents being indexed
//       "search_query: <text>"     for queries
//   - We deliberately do NOT shard input texts — the caller is responsible for
//     trimming to a sensible length (we embed name+headline+first_paragraph,
//     not raw bodies, per the plan's "embed the semantic summary" rule).

import type { EmbedKind, EmbedProvider } from "./types.js";
import { l2Normalize } from "./types.js";

const MODEL_ID = "nomic-ai/nomic-embed-text-v1.5";

// Module-level cache so reloads inside the same daemon don't re-download.
let pipelinePromise: Promise<unknown> | null = null;

async function getPipeline(): Promise<(arg: string, opts?: unknown) => Promise<unknown>> {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      // Dynamic import — keeps the ONNX runtime out of cold-start for daemons
      // that never embed.
      const mod = await import("@xenova/transformers");
      const { pipeline, env } = mod as unknown as {
        pipeline: (task: string, model: string) => Promise<unknown>;
        env: { cacheDir?: string };
      };
      if (process.env.XENOVA_CACHE_DIR) env.cacheDir = process.env.XENOVA_CACHE_DIR;
      // feature-extraction is the @xenova pipeline kind for embedding models.
      return pipeline("feature-extraction", MODEL_ID);
    })();
  }
  return (await pipelinePromise) as (arg: string, opts?: unknown) => Promise<unknown>;
}

function prefixFor(kind: EmbedKind): string {
  return kind === "query" ? "search_query: " : "search_document: ";
}

export class NomicEmbedProvider implements EmbedProvider {
  readonly model_id = MODEL_ID;
  readonly dimensions = 768;

  async embed(texts: string[], kind: EmbedKind): Promise<number[][]> {
    if (texts.length === 0) return [];
    const pipe = await getPipeline();
    const prefix = prefixFor(kind);
    const out: number[][] = [];
    for (const text of texts) {
      const t = (text ?? "").trim().slice(0, 2048);
      const result = (await pipe(prefix + t, { pooling: "mean", normalize: true })) as {
        data: Float32Array;
      };
      const arr = Array.from(result.data);
      out.push(l2Normalize(arr));
    }
    return out;
  }
}

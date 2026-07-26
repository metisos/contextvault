// Phase 4 follow-up — embed every existing version whose embedding is null.
//
// Idempotent: safe to re-run. Resumable: progress is per-document, so a crash
// loses at most one in-flight doc.
//
// Usage:
//   npx tsx scripts/backfill-embeddings.ts
//     [--workspace ws-xxx]    [optional, all workspaces if omitted]
//     [--batch 32]             [docs per embed call; default 32]
//     [--dry-run]              [count only]

import { MongoClient } from "mongodb";
import { parseArgs } from "node:util";
import { config as loadEnv } from "dotenv";
import { makeEmbedProvider } from "contextvault-daemon/embed/factory";

loadEnv({ path: ".env.local" });

function args() {
  const { values } = parseArgs({
    options: {
      workspace: { type: "string" },
      batch: { type: "string", default: "32" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  return {
    workspace: values.workspace as string | undefined,
    batch: Math.max(1, Number(values.batch)),
    dryRun: Boolean(values["dry-run"]),
  };
}

async function main() {
  const opts = args();
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error("MONGODB_URI not set"); process.exit(1); }

  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(process.env.MONGODB_DB ?? "contextvault_db");
  const versions = db.collection<{
    workspace_id: string; uri: string; version: number;
    name?: string; headline: string | null; first_paragraph: string | null;
    embedding: number[] | null; semantic_text: string | null;
  }>("versions");

  const filter: Record<string, unknown> = { embedding: null };
  if (opts.workspace) filter.workspace_id = opts.workspace;

  const total = await versions.countDocuments(filter);
  console.log(`${total} versions to embed${opts.workspace ? ` (workspace: ${opts.workspace})` : ""}\n`);
  if (opts.dryRun || total === 0) { await client.close(); return; }

  const embedder = makeEmbedProvider();
  console.log(`embedder: ${embedder.model_id} (${embedder.dimensions}d)\n`);

  let done = 0;
  const cursor = versions.find(filter).batchSize(opts.batch);
  let batch: Array<{ workspace_id: string; uri: string; version: number; text: string }> = [];

  const flush = async () => {
    if (batch.length === 0) return;
    const texts = batch.map((b) => b.text);
    const embs = await embedder.embed(texts, "document");
    const ops = batch.map((b, i) => ({
      updateOne: {
        filter: { workspace_id: b.workspace_id, uri: b.uri, version: b.version },
        update: { $set: { embedding: embs[i], semantic_text: b.text } },
      },
    }));
    await versions.bulkWrite(ops, { ordered: false });
    done += batch.length;
    process.stdout.write(`\r  ${done}/${total} (${Math.floor((done / total) * 100)}%)`);
    batch = [];
  };

  for await (const v of cursor) {
    // Same recipe as commitWrite: embed name + headline + first_paragraph
    const text = [v.name, v.headline, v.first_paragraph].filter(Boolean).join("\n");
    if (!text.trim()) continue;
    batch.push({ workspace_id: v.workspace_id, uri: v.uri, version: v.version, text });
    if (batch.length >= opts.batch) await flush();
  }
  await flush();
  console.log(`\n\nDone — ${done} embedded.`);
  await client.close();
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });

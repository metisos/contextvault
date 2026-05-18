// Phase 0 smoke — verify Atlas connectivity, basic CRUD, and Vector Search
// availability on the configured cluster + tier. Exits 0 on success.
//
// Run:  npx tsx scripts/cloud-smoke.ts
// Env:  MONGODB_URI, MONGODB_DB (defaults to contextvault_smoke)

import { MongoClient, type Db, ObjectId } from "mongodb";
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB ?? "contextvault_smoke";

if (!MONGODB_URI) {
  console.error("MONGODB_URI not set");
  process.exit(1);
}

const COLLECTION = "smoke_test";
const VECTOR_INDEX = "smoke_vector_idx";

async function step<T>(label: string, fn: () => Promise<T>): Promise<T> {
  process.stdout.write(`  ${label}... `);
  const t0 = Date.now();
  try {
    const out = await fn();
    console.log(`✓ ${Date.now() - t0}ms`);
    return out;
  } catch (e) {
    console.log(`✗`);
    throw e;
  }
}

async function main(): Promise<void> {
  console.log(`Atlas smoke against ${MONGODB_URI!.replace(/:[^@/]+@/, ":***@")}`);
  console.log(`Database: ${MONGODB_DB}\n`);

  const client = new MongoClient(MONGODB_URI!);

  await step("connect", () => client.connect());
  const db: Db = client.db(MONGODB_DB);
  const col = db.collection(COLLECTION);

  // Idempotent cleanup of any leftover smoke rows
  await step("cleanup prior runs", async () => {
    await col.deleteMany({ _smoke: true });
  });

  // CRUD
  const docId = new ObjectId();
  await step("insert doc", async () => {
    await col.insertOne({
      _id: docId,
      _smoke: true,
      workspace_id: "ws-smoke",
      uri: "ctx://ws-smoke/test/hello.md",
      name: "Hello",
      headline: "smoke test artifact",
      first_paragraph: "This is a Phase-0 smoke test.",
      embedding: Array(768).fill(0).map(() => Math.random() * 2 - 1),
    });
  });

  await step("read doc", async () => {
    const found = await col.findOne({ _id: docId });
    if (!found) throw new Error("doc not found after insert");
    if (found.workspace_id !== "ws-smoke") throw new Error("workspace_id mismatch");
  });

  await step("compound index { workspace_id, uri }", async () => {
    await col.createIndex({ workspace_id: 1, uri: 1 }, { name: "ws_uri_smoke" });
  });

  // Vector Search index — the big availability check.
  // On M0 free tier, Atlas Vector Search is available (verified 2024+);
  // on older clusters it may not be. Surface the error explicitly.
  let vectorSupported = false;
  try {
    await step("create vector search index", async () => {
      // Use the runCommand variant — works across driver versions.
      await db.command({
        createSearchIndexes: COLLECTION,
        indexes: [
          {
            name: VECTOR_INDEX,
            type: "vectorSearch",
            definition: {
              fields: [
                {
                  type: "vector",
                  path: "embedding",
                  numDimensions: 768,
                  similarity: "cosine",
                },
                {
                  type: "filter",
                  path: "workspace_id",
                },
              ],
            },
          },
        ],
      });
    });
    vectorSupported = true;
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (/already exists/i.test(msg)) {
      vectorSupported = true;
      console.log(`    (index already exists — treating as success)`);
    } else {
      console.log(`    ⚠️  Vector Search NOT available on this cluster:`);
      console.log(`    ${msg.slice(0, 200)}`);
    }
  }

  // Index propagation is async on Atlas — drop without waiting for query test.
  // (A real $vectorSearch query would need to wait for the index to be QUERYABLE,
  // typically ~30s on M0. Out of scope for this smoke.)

  // Cleanup
  await step("cleanup", async () => {
    await col.deleteMany({ _smoke: true });
    try {
      await col.dropIndex("ws_uri_smoke");
    } catch {}
    if (vectorSupported) {
      try {
        await db.command({ dropSearchIndex: COLLECTION, name: VECTOR_INDEX });
      } catch {}
    }
  });

  await client.close();

  console.log(`\nResult: connectivity OK${vectorSupported ? ", Vector Search OK" : ", Vector Search NOT available"}`);
  process.exit(vectorSupported ? 0 : 2);
}

main().catch((e) => {
  console.error("\nFATAL:", e);
  process.exit(1);
});

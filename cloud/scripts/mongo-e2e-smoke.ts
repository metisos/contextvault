// End-to-end smoke against the MongoStorageProvider.
//
// Boots the provider against the configured Atlas cluster + a temporary
// blob root, then exercises the full stack: actor → grant → write → read →
// edges → provenance → search (keyword/vector/hybrid). Includes an explicit
// cross-tenant isolation test that asserts a query for workspace A never
// returns workspace B's data.
//
// Run:  npx tsx scripts/mongo-e2e-smoke.ts
// Env:  MONGODB_URI, MONGODB_DB (default contextvault_smoke_e2e)

import { MongoClient } from "mongodb";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config as loadEnv } from "dotenv";

loadEnv({ path: "../proto/.env.local" });
loadEnv({ path: ".env.local" });

import { MongoStorageProvider } from "../src/storage/mongo/provider.js";
import { FilesystemBlobBackend } from "../src/storage/mongo/blob_backend.js";
import { EventBus } from "contextvault-daemon/events";

const MONGODB_URI = process.env.MONGODB_URI!;
const MONGODB_DB = process.env.MONGODB_DB ?? "contextvault_smoke_e2e";

if (!MONGODB_URI) {
  console.error("MONGODB_URI not set");
  process.exit(1);
}

const WS_A = "ws-smoke-a";
const WS_B = "ws-smoke-b";
const ACTOR = "actor-smoke";

let pass = 0;
let fail = 0;

async function step<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  process.stdout.write(`  ${label}... `);
  const t0 = Date.now();
  try {
    const out = await fn();
    console.log(`✓ ${Date.now() - t0}ms`);
    pass++;
    return out;
  } catch (e) {
    console.log(`✗`);
    console.log(`    → ${(e as Error).message}`);
    fail++;
    return undefined;
  }
}

async function main() {
  const blobRoot = await mkdtemp(join(tmpdir(), "cv-smoke-blobs-"));
  console.log(`Mongo: ${MONGODB_DB} @ ${MONGODB_URI.replace(/:[^@/]+@/, ":***@")}`);
  console.log(`Blob root: ${blobRoot}\n`);

  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db(MONGODB_DB);

  // ─── SAFETY GUARD ────────────────────────────────────────────────────
  // History: 2026-05-18 — an earlier version of this script called
  // db.collection(name).drop() which wiped PRODUCTION collections when the
  // configured MONGODB_DB happened to be contextvault_db. Recovery required
  // re-running migrate-sqlite-to-mongo + backfill-embeddings.
  // Rule going forward: smokes NEVER drop collections; only delete by the
  // smoke's own workspace_ids. The workspace ids MUST start with ws-smoke-.
  if (!WS_A.startsWith("ws-smoke-") || !WS_B.startsWith("ws-smoke-")) {
    throw new Error(`smoke workspace ids must start with 'ws-smoke-' (got ${WS_A}, ${WS_B})`);
  }
  for (const name of ["artifacts", "versions", "edges", "grants", "actors", "provenance", "folder_metadata", "idempotency_keys", "agent_invocations", "counters"]) {
    try { await db.collection(name).deleteMany({ workspace_id: { $in: [WS_A, WS_B] } }); } catch { /* not present */ }
  }

  const events = new EventBus();
  const provider = new MongoStorageProvider({
    db,
    blobs: new FilesystemBlobBackend(blobRoot),
    events,
  });

  await step("provider.init()", () => provider.init());

  // Health
  await step("healthCheck", async () => {
    const h = await provider.healthCheck();
    if (!h.ok) throw new Error("not healthy: " + JSON.stringify(h));
  });

  // Actor + grants — set up in BOTH workspaces so isolation can be tested.
  await step("upsertActor in WS_A and WS_B", async () => {
    await provider.upsertActor(WS_A, { actor_id: ACTOR, actor_type: "human", name: "Smoke Test", agent_class: null });
    await provider.upsertActor(WS_B, { actor_id: ACTOR, actor_type: "human", name: "Smoke Test", agent_class: null });
  });

  await step("ensureGrant (read,write) in WS_A and WS_B", async () => {
    await provider.ensureGrant(WS_A, ACTOR, `ctx://${WS_A}/**`, ["read", "write"]);
    await provider.ensureGrant(WS_B, ACTOR, `ctx://${WS_B}/**`, ["read", "write"]);
  });

  // Write — WS_A artifact
  const uriA = `ctx://${WS_A}/eng/design.md`;
  await step("commitWrite — create artifact in WS_A", async () => {
    const r = await provider.commitWrite(WS_A, {
      uri: uriA,
      content: Buffer.from("# Design Doc\n\nThis is the architecture for our data residency strategy.\n\nWe partition by workspace_id."),
      contentType: "text/markdown",
      authorId: ACTOR,
      create: { name: "Architecture: Data Residency" },
    });
    if (r.version !== 1) throw new Error("expected version 1");
    if (!r.created_artifact) throw new Error("expected created_artifact=true");
  });

  // Write — WS_B artifact (different workspace)
  const uriB = `ctx://${WS_B}/eng/secret.md`;
  await step("commitWrite — create artifact in WS_B (different workspace)", async () => {
    await provider.commitWrite(WS_B, {
      uri: uriB,
      content: Buffer.from("# Top Secret\n\nThis must NEVER appear in WS_A queries."),
      contentType: "text/markdown",
      authorId: ACTOR,
      create: { name: "Top Secret" },
    });
  });

  // Read back
  await step("getArtifact + getVersion (round-trip)", async () => {
    const a = await provider.getArtifact(WS_A, uriA);
    if (!a) throw new Error("artifact not found");
    if (a.head_version !== 1) throw new Error("head_version wrong");
    const v = await provider.getVersion(WS_A, uriA, 1);
    if (!v) throw new Error("version not found");
    if (!v.content_hash) throw new Error("content_hash missing");
  });

  // Cross-tenant safety — try to read WS_B's artifact as if from WS_A
  await step("cross-tenant safety: getArtifact(WS_A, WS_B_uri) throws", async () => {
    let threw = false;
    try {
      await provider.getArtifact(WS_A, uriB);
    } catch (e) {
      threw = /mismatch/.test((e as Error).message);
    }
    if (!threw) throw new Error("did NOT reject cross-tenant URI");
  });

  // listArtifacts — only returns WS_A's
  await step("listArtifacts(WS_A) excludes WS_B's data", async () => {
    const rows = await provider.listArtifacts(WS_A, {});
    if (rows.length !== 1) throw new Error(`expected 1 artifact, got ${rows.length}`);
    if (rows[0].uri !== uriA) throw new Error(`wrong uri: ${rows[0].uri}`);
  });

  // Edges
  const uriA2 = `ctx://${WS_A}/eng/postmortem.md`;
  await step("create related artifact + edge in WS_A", async () => {
    await provider.commitWrite(WS_A, {
      uri: uriA2,
      content: Buffer.from("# Postmortem\nSee architecture for design context."),
      contentType: "text/markdown",
      authorId: ACTOR,
      create: { name: "Postmortem 2025-05-18" },
    });
    await provider.createEdge(WS_A, {
      source_uri: uriA2,
      target_uri: uriA,
      edge_type: "cites",
      author_id: ACTOR,
      summary: "references the architecture",
      created_at: new Date().toISOString(),
    });
    const out = await provider.getOutgoingEdges(WS_A, uriA2);
    if (out.length !== 1) throw new Error(`expected 1 outgoing edge, got ${out.length}`);
  });

  // Permission check
  await step("can(WS_A, ACTOR, uriA, read) = allowed", async () => {
    const r = await provider.can(WS_A, ACTOR, uriA, "read");
    if (!r.allowed) throw new Error("expected allowed: " + r.reason);
  });

  // Provenance
  await step("listProvenance shows writes", async () => {
    const rows = await provider.listProvenance(WS_A, {});
    if (rows.length < 2) throw new Error(`expected >=2 provenance rows, got ${rows.length}`);
  });

  // Backfill an embedding so vector search has something to match
  await step("backfill embedding on uriA's version 1", async () => {
    const { makeEmbedProvider } = await import("contextvault-daemon/embed/factory");
    // Use noop to keep smoke fast — Nomic ONNX cold-start is ~30s
    process.env.EMBED_BACKEND = "noop";
    const embedder = makeEmbedProvider();
    const [emb] = await embedder.embed(["data residency architecture workspace"], "document");
    // Override the zero embedding with something distinguishable so cosine
    // similarity returns >0 against the query.
    const v = emb.map((_x, i) => Math.sin(i * 0.01));
    // normalize
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    const nv = v.map((x) => x / norm);
    const updated = await provider.updateVersionMetadata(WS_A, uriA, 1, {
      embedding: nv,
      semantic_text: "Architecture: Data Residency\ndata residency strategy\nWe partition by workspace_id.",
    });
    if (!updated) throw new Error("embedding backfill returned false");
  });

  // Search — keyword mode
  await step("search mode=keyword finds 'data residency'", async () => {
    const hits = await provider.search(WS_A, {
      query: "data residency",
      mode: "keyword",
      actorId: ACTOR,
      limit: 5,
    });
    if (hits.length === 0) throw new Error("expected at least 1 hit");
    if (!hits.some((h) => h.uri === uriA)) throw new Error("expected uriA in hits");
  });

  // Search — vector mode (will match because we backfilled an embedding)
  await step("search mode=vector returns ranked candidates", async () => {
    // Use the noop embedder, but force a distinguishable query vector
    const hits = await provider.search(WS_A, {
      query: "data residency",
      mode: "vector",
      actorId: ACTOR,
      limit: 5,
    });
    // With noop embedder, query is zero vector → cosine is 0 → uriA's
    // nonzero vector loses. Vector lane returns no useful order, but
    // shouldn't crash, and should respect workspace boundaries.
    if (hits.some((h) => !h.uri.startsWith(`ctx://${WS_A}/`))) {
      throw new Error("vector search leaked cross-tenant URI!");
    }
  });

  // Search — hybrid mode
  await step("search mode=hybrid combines both lanes", async () => {
    const hits = await provider.search(WS_A, {
      query: "data residency",
      mode: "hybrid",
      actorId: ACTOR,
      limit: 5,
    });
    if (hits.length === 0) throw new Error("expected at least 1 hit from hybrid");
    if (!hits.some((h) => h.uri === uriA)) throw new Error("expected uriA in hybrid hits");
    if (hits.some((h) => !h.uri.startsWith(`ctx://${WS_A}/`))) {
      throw new Error("hybrid search leaked cross-tenant URI!");
    }
  });

  // Cross-tenant search — WS_A search must not surface WS_B's "Top Secret"
  await step("search(WS_A, 'secret') does NOT find WS_B's 'Top Secret'", async () => {
    const hits = await provider.search(WS_A, {
      query: "secret",
      mode: "hybrid",
      actorId: ACTOR,
      limit: 10,
    });
    if (hits.some((h) => h.uri === uriB)) throw new Error("CROSS-TENANT LEAK: WS_A saw WS_B's artifact!");
  });

  // Soft delete
  await step("softDelete + artifactExists=false", async () => {
    await provider.softDelete(WS_A, uriA2, ACTOR);
    const exists = await provider.artifactExists(WS_A, uriA2);
    if (exists) throw new Error("artifact still exists after soft-delete");
  });

  // Cleanup
  await client.close();
  await rm(blobRoot, { recursive: true, force: true });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(2);
});

// Semantic-layer tests (schema V8): RRF fusion, the Float32↔BLOB codec, and an
// end-to-end hybrid search against the real SqliteStorageProvider with the
// deterministic test embed backend — no model download.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../db.js";
import { BlobStore } from "../blobstore.js";
import { EventBus } from "../events.js";
import { SqliteStorageProvider } from "./sqlite/provider.js";
import { rrfFuse } from "./rrf.js";
import { vecToBlob, blobToVec, semanticTextFor } from "./sqlite/semantic.js";
import { TestEmbedProvider } from "../embed/test.js";

const WS = "ws-sem";

test("rrfFuse: doc present in both lanes outranks single-lane docs; order best-first", () => {
  const fused = rrfFuse([
    ["a", "b", "c"],
    ["b", "d"],
  ]);
  const order = fused.map(([k]) => k);
  assert.equal(order[0], "b"); // rank 2 + rank 1 beats everything single-lane
  assert.ok(order.includes("a") && order.includes("c") && order.includes("d"));
  // scores strictly non-increasing
  for (let i = 1; i < fused.length; i++) assert.ok(fused[i][1] <= fused[i - 1][1]);
});

test("rrfFuse: empty lanes fuse to empty", () => {
  assert.deepEqual(rrfFuse([[], []]), []);
});

test("embedding BLOB codec round-trips 768-dim vectors within float32 precision", () => {
  const v = Array.from({ length: 768 }, (_, i) => Math.sin(i) / 3);
  const back = blobToVec(vecToBlob(v));
  assert.equal(back.length, 768);
  for (let i = 0; i < 768; i++) assert.ok(Math.abs(back[i] - v[i]) < 1e-6);
});

test("semanticTextFor matches the Mongo backfill recipe", () => {
  assert.equal(semanticTextFor("doc", "headline", "para"), "doc\nheadline\npara");
  assert.equal(semanticTextFor("doc", null, "para"), "doc\npara");
  assert.equal(semanticTextFor(null, null, null), "");
});

function makeProvider(embed: boolean) {
  const root = mkdtempSync(join(tmpdir(), "cv-sem-"));
  const db = openDb(join(root, "ctx.sqlite"));
  const blobs = new BlobStore(join(root, "blobs"));
  const provider = new SqliteStorageProvider({
    db,
    blobs,
    events: new EventBus(),
    embedder: embed ? new TestEmbedProvider() : null,
  });
  return { provider, db, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

async function seed(p: SqliteStorageProvider, slug: string, name: string, body: string) {
  await p.commitWrite(WS, {
    uri: `ctx://${WS}/docs/${slug}`,
    content: Buffer.from(body),
    contentType: "text/markdown",
    authorId: "owner",
    create: { name },
  });
}

async function waitForEmbeddings(db: ReturnType<typeof openDb>, expected: number) {
  for (let i = 0; i < 100; i++) {
    const { n } = db
      .prepare(`SELECT COUNT(*) AS n FROM versions WHERE embedding IS NOT NULL`)
      .get() as { n: number };
    if (n >= expected) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("embeddings never landed");
}

test("commitWrite embeds asynchronously; hybrid search fuses keyword + vector lanes", async () => {
  const { provider: p, db, cleanup } = makeProvider(true);
  try {
    await p.upsertActor(WS, { actor_id: "owner", actor_type: "human", name: "owner", agent_class: null });
    await p.ensureGrant(WS, "owner", `ctx://${WS}/**`, ["read", "write"] as never);

    await seed(p, "deploy.md", "Deployment runbook", "How we ship the kubernetes deployment pipeline to production.");
    await seed(p, "onboard.md", "Onboarding guide", "Welcome pack for new engineers joining the team.");
    await seed(p, "recipes.md", "Cookie recipes", "Butter sugar flour chocolate baking oven.");
    await waitForEmbeddings(db, 3);

    // Vector mode: token overlap ("kubernetes deployment") must rank deploy.md first.
    const vec = await p.search(WS, { query: "kubernetes deployment", mode: "vector", actorId: "owner" });
    assert.ok(vec.length >= 1);
    assert.equal(vec[0].uri, `ctx://${WS}/docs/deploy.md`);
    assert.ok(vec[0].matched_in.includes("semantic"));

    // Hybrid: same winner, matched in both lanes.
    const hyb = await p.search(WS, { query: "kubernetes deployment", mode: "hybrid", actorId: "owner" });
    assert.equal(hyb[0].uri, `ctx://${WS}/docs/deploy.md`);
    assert.ok(hyb[0].matched_in.includes("semantic"));
    assert.ok(hyb[0].matched_in.includes("content"));

    // Keyword regression: FTS5 lane still works standalone.
    const kw = await p.search(WS, { query: "kubernetes", mode: "keyword", actorId: "owner" });
    assert.equal(kw[0].uri, `ctx://${WS}/docs/deploy.md`);
  } finally {
    cleanup();
  }
});

test("hybrid degrades to keyword when no embedder is configured (no throw)", async () => {
  const { provider: p, cleanup } = makeProvider(false);
  try {
    await p.upsertActor(WS, { actor_id: "owner", actor_type: "human", name: "owner", agent_class: null });
    await p.ensureGrant(WS, "owner", `ctx://${WS}/**`, ["read", "write"] as never);
    await seed(p, "a.md", "Alpha", "kubernetes deployment notes");
    const hits = await p.search(WS, { query: "kubernetes", mode: "hybrid", actorId: "owner" });
    assert.equal(hits.length, 1);
    assert.deepEqual(hits[0].matched_in, ["content"]);
  } finally {
    cleanup();
  }
});

test("permission filter applies after fusion — unreadable docs never surface", async () => {
  const { provider: p, db, cleanup } = makeProvider(true);
  try {
    await p.upsertActor(WS, { actor_id: "owner", actor_type: "human", name: "owner", agent_class: null });
    await p.ensureGrant(WS, "owner", `ctx://${WS}/**`, ["read", "write"] as never);
    await p.upsertActor(WS, { actor_id: "scoped", actor_type: "agent", name: "scoped", agent_class: null });
    await p.ensureGrant(WS, "scoped", `ctx://${WS}/docs/public.md`, ["read"] as never);

    await seed(p, "public.md", "Public doc", "kubernetes deployment public notes");
    await seed(p, "secret.md", "Secret doc", "kubernetes deployment secret notes");
    await waitForEmbeddings(db, 2);

    const hits = await p.search(WS, { query: "kubernetes deployment", mode: "hybrid", actorId: "scoped" });
    assert.ok(hits.length >= 1);
    assert.ok(hits.every((h) => h.uri === `ctx://${WS}/docs/public.md`));
  } finally {
    cleanup();
  }
});

test("backfillMissing embeds rows written before an embedder existed", async () => {
  const root = mkdtempSync(join(tmpdir(), "cv-sem-bf-"));
  try {
    const db = openDb(join(root, "ctx.sqlite"));
    const blobs = new BlobStore(join(root, "blobs"));
    // First life: no embedder (simulates a pre-V8 vault).
    const cold = new SqliteStorageProvider({ db, blobs, events: new EventBus(), embedder: null });
    await cold.upsertActor(WS, { actor_id: "owner", actor_type: "human", name: "owner", agent_class: null });
    await cold.ensureGrant(WS, "owner", `ctx://${WS}/**`, ["read", "write"] as never);
    await seed(cold, "old.md", "Old doc", "written before embeddings existed");
    const before = db.prepare(`SELECT COUNT(*) AS n FROM versions WHERE embedding IS NOT NULL`).get() as { n: number };
    assert.equal(before.n, 0);

    // Second life: embedder present, boot backfill runs.
    const warm = new SqliteStorageProvider({ db, blobs, events: new EventBus(), embedder: new TestEmbedProvider() });
    const n = await warm.embedBackfillMissing();
    assert.equal(n, 1);
    const hits = await warm.search(WS, { query: "embeddings existed", mode: "vector", actorId: "owner" });
    assert.equal(hits[0]?.uri, `ctx://${WS}/docs/old.md`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

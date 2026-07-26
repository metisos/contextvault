// HTTP-level daemon smoke against STORAGE_PROVIDER=mongo.
//
// Boots the daemon in-process with AUTH_PROVIDER=test + ORG_PROVIDER=test +
// STORAGE_PROVIDER=mongo, then makes real HTTP requests against it to exercise
// each refactored route. Cleans up its mongo state when done.
//
// Run: npx tsx scripts/daemon-mongo-smoke.ts

import { config as loadEnv } from "dotenv";
loadEnv({ path: "../proto/.env.local" });
loadEnv({ path: ".env.local" });

// Configure providers BEFORE importing makeServer (factory reads env at boot)
process.env.AUTH_PROVIDER = "test";
process.env.ORG_PROVIDER = "test";
process.env.STORAGE_PROVIDER = "mongo";
process.env.EMBED_BACKEND = "noop";
delete process.env.ANTHROPIC_API_KEY; // skip /chat (Anthropic-dependent)

import { EventBus } from "contextvault-daemon/events";
import { makeServer } from "contextvault-daemon/server";
import { makeAuthProvider } from "contextvault-daemon/auth/factory";
import { makeOrgProvider } from "contextvault-daemon/org/factory";
import { makeStorageProvider } from "contextvault-daemon/storage/factory";
import type { Server } from "node:http";
import { MongoClient } from "mongodb";

const WS = "ws-daemon-smoke";
const UID = "test-user-daemon";
const TOKEN = `test:${UID}:${WS}`;
const PORT = 17777;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
async function step(label: string, fn: () => Promise<unknown>) {
  process.stdout.write(`  ${label}... `);
  const t0 = Date.now();
  try {
    await fn();
    console.log(`✓ ${Date.now() - t0}ms`);
    pass++;
  } catch (e) {
    console.log(`✗`);
    console.log(`    → ${(e as Error).message}`);
    fail++;
  }
}

async function req(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>) {
  const r = await fetch(BASE + path, {
    method,
    headers: {
      "Authorization": `Bearer ${TOKEN}`,
      "X-Org-Id": WS,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let parsed: unknown = undefined;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { parsed = text; }
  return { status: r.status, body: parsed as Record<string, unknown> };
}

async function expect(label: string, status: number, ok: (b: Record<string, unknown>) => boolean | string, method: string, path: string, body?: unknown) {
  await step(label, async () => {
    const r = await req(method, path, body);
    if (r.status !== status) throw new Error(`expected status ${status}, got ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
    const check = ok(r.body);
    if (check === false) throw new Error(`unexpected body: ${JSON.stringify(r.body).slice(0, 400)}`);
    if (typeof check === "string") throw new Error(check);
  });
}

async function main() {
  console.log(`Daemon HTTP smoke against ${BASE} with STORAGE_PROVIDER=mongo\n`);

  // Clean mongo state from prior runs
  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const dbName = process.env.MONGODB_DB ?? "contextvault_db";
  for (const c of ["artifacts", "versions", "edges", "grants", "actors", "provenance", "folder_metadata", "idempotency_keys", "agent_invocations", "counters"]) {
    try { await client.db(dbName).collection(c).deleteMany({ workspace_id: WS }); } catch {}
  }
  await client.close();

  // Boot daemon in-process
  const bus = new EventBus();
  const storageRes = await makeStorageProvider(bus);
  const app = makeServer({
    storage: storageRes.provider,
    storageKind: storageRes.kind,
    db: storageRes.legacyDb,
    blobs: storageRes.legacyBlobs,
    bus,
    auth: await makeAuthProvider(),
    org: await makeOrgProvider(),
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(PORT, () => resolve(s));
  });

  try {
    await expect("GET /health", 200, (b) => b.ok === true && (b.storage as { kind?: string })?.kind === "mongo", "GET", "/health");

    await expect("POST /artifacts (create)", 201, (b) => Boolean(b.artifact && b.version === 1),
      "POST", "/artifacts", {
        uri: `ctx://${WS}/eng/architecture.md`,
        name: "Architecture",
        content_type: "text/markdown",
        content: "# Architecture\n\nWe shard by workspace_id for data residency.",
      });

    await expect("GET /artifacts (round-trip)", 200,
      (b) => (b.artifact as { uri: string }).uri === `ctx://${WS}/eng/architecture.md` && typeof b.content === "string",
      "GET", `/artifacts?uri=ctx://${WS}/eng/architecture.md`);

    await expect("GET /artifacts/list", 200, (b) => Array.isArray(b.artifacts) && (b.artifacts as unknown[]).length >= 1, "GET", "/artifacts/list");

    await expect("POST /artifacts (second)", 201, (b) => b.version === 1,
      "POST", "/artifacts", {
        uri: `ctx://${WS}/eng/postmortem.md`,
        name: "Postmortem 2026-05-18",
        content_type: "text/markdown",
        content: "# Postmortem\n\nReferenced the architecture document.",
      });

    await expect("POST /edges (cites)", 201, (b) => Boolean(b.edge),
      "POST", "/edges", {
        source_uri: `ctx://${WS}/eng/postmortem.md`,
        target_uri: `ctx://${WS}/eng/architecture.md`,
        edge_type: "cites",
      });

    await expect("GET /edges (outbound)", 200, (b) => Array.isArray(b.edges) && (b.edges as unknown[]).length === 1,
      "GET", `/edges?source=ctx://${WS}/eng/postmortem.md`);

    await expect("GET /edges/all", 200, (b) => Array.isArray(b.edges) && (b.edges as unknown[]).length === 1,
      "GET", "/edges/all");

    await expect("GET /catalog", 200, (b) => (b as { artifact_count?: number }).artifact_count === 2 && Array.isArray((b as { departments?: unknown[] }).departments),
      "GET", "/catalog");

    await expect("GET /catalog/dept/eng", 200, (b) => Array.isArray((b as { folders?: unknown[] }).folders),
      "GET", "/catalog/dept/eng");

    await expect("GET /search?q=data residency (keyword)", 200, (b) => Array.isArray(b.hits) && (b.hits as unknown[]).length >= 1,
      "GET", "/search?q=data%20residency&mode=keyword");

    await expect("GET /search?q=data residency (hybrid)", 200, (b) => Array.isArray(b.hits) && (b.hits as unknown[]).length >= 1,
      "GET", "/search?q=data%20residency&mode=hybrid");

    await expect("GET /provenance", 200, (b) => Array.isArray(b.provenance),
      "GET", "/provenance");

    await expect("PUT /folders/metadata/eng (owner-only succeeds)", 200, (b) => Boolean(b.folder),
      "PUT", "/folders/metadata/eng", { description: "Engineering department" });

    await expect("GET /folders/metadata", 200, (b) => Array.isArray(b.folders) && (b.folders as unknown[]).length >= 1,
      "GET", "/folders/metadata");

    await expect("GET /workers", 200, (b) => Array.isArray(b.workers),
      "GET", "/workers");

    await expect("DELETE /artifacts (soft-delete)", 200, (b) => typeof b.deleted_at === "string",
      "DELETE", `/artifacts?uri=ctx://${WS}/eng/postmortem.md`);
  } finally {
    server.close();
    await storageRes.provider.close().catch(() => {});
    if (storageRes.mongoClient) await storageRes.mongoClient.close().catch(() => {});
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error("FATAL:", e); process.exit(2); });

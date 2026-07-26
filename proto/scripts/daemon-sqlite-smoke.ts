// Same HTTP-level smoke as daemon-mongo-smoke.ts but pinned to SQLite.
// Run: npx tsx scripts/daemon-sqlite-smoke.ts

import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = mkdtempSync(join(tmpdir(), "cv-sqlite-smoke-"));

process.env.AUTH_PROVIDER = "test";
process.env.ORG_PROVIDER = "test";
process.env.STORAGE_PROVIDER = "sqlite";
process.env.EMBED_BACKEND = "test";
process.env.RCOM_ROOT = ROOT;
delete process.env.ANTHROPIC_API_KEY;

import { EventBus } from "../src/events.js";
import { makeServer } from "../src/server.js";
import { makeAuthProvider } from "../src/auth/factory.js";
import { makeOrgProvider } from "../src/org/factory.js";
import { makeStorageProvider } from "../src/storage/factory.js";
import type { Server } from "node:http";

const WS = "ws-sqlite-smoke";
const UID = "test-user-sqlite";
const TOKEN = `test:${UID}:${WS}`;
const PORT = 17779;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
async function step(label: string, fn: () => Promise<unknown>) {
  process.stdout.write(`  ${label}... `);
  const t0 = Date.now();
  try { await fn(); console.log(`✓ ${Date.now() - t0}ms`); pass++; }
  catch (e) { console.log(`✗`); console.log(`    → ${(e as Error).message}`); fail++; }
}

async function req(method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + path, {
    method,
    headers: { "Authorization": `Bearer ${TOKEN}`, "X-Org-Id": WS, "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
}

async function expect(label: string, status: number, ok: (b: Record<string, unknown>) => boolean | string, method: string, path: string, body?: unknown) {
  await step(label, async () => {
    const r = await req(method, path, body);
    if (r.status !== status) throw new Error(`expected ${status}, got ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
    const c = ok(r.body);
    if (c === false) throw new Error(`bad body: ${JSON.stringify(r.body).slice(0, 300)}`);
    if (typeof c === "string") throw new Error(c);
  });
}

async function main() {
  console.log(`Daemon HTTP smoke against ${BASE} with STORAGE_PROVIDER=sqlite\n`);
  const bus = new EventBus();
  const storageRes = await makeStorageProvider(bus);
  const app = makeServer({
    storage: storageRes.provider, storageKind: storageRes.kind,
    db: storageRes.legacyDb, blobs: storageRes.legacyBlobs,
    bus, auth: await makeAuthProvider(), org: await makeOrgProvider(),
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(PORT, () => resolve(s));
  });

  try {
    await expect("GET /health", 200, (b) => b.ok === true && (b.storage as { kind?: string }).kind === "sqlite", "GET", "/health");
    await expect("POST /artifacts", 201, (b) => b.version === 1, "POST", "/artifacts", {
      uri: `ctx://${WS}/eng/doc.md`, name: "Doc", content_type: "text/markdown",
      content: "# Doc\n\nSqlite-mode test.",
    });
    await expect("GET /artifacts", 200, (b) => typeof b.content === "string", "GET", `/artifacts?uri=ctx://${WS}/eng/doc.md`);
    await expect("GET /artifacts/list", 200, (b) => Array.isArray(b.artifacts), "GET", "/artifacts/list");
    await expect("GET /catalog", 200, (b) => typeof b.artifact_count === "number", "GET", "/catalog");
    await expect("GET /search keyword", 200, (b) => Array.isArray(b.hits), "GET", "/search?q=sqlite&mode=keyword");
    // V8: hybrid is a first-class SQLite mode now (test embed backend in this
    // smoke). Degradation to keyword only happens with no embed backend.
    await expect("GET /search hybrid (V8 semantic)", 200, (b) => b.mode === "hybrid" && Array.isArray(b.hits), "GET", "/search?q=sqlite&mode=hybrid");
    await expect("GET /provenance", 200, (b) => Array.isArray(b.provenance), "GET", "/provenance");
    await expect("DELETE /artifacts", 200, (b) => typeof b.deleted_at === "string", "DELETE", `/artifacts?uri=ctx://${WS}/eng/doc.md`);
  } finally {
    server.close();
    await storageRes.provider.close().catch(() => {});
    rmSync(ROOT, { recursive: true, force: true });
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error("FATAL:", e); process.exit(2); });

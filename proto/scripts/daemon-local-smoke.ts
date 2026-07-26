// HTTP-level smoke for LOCAL VAULT mode — AUTH_PROVIDER=local + ORG_PROVIDER=local
// + STORAGE_PROVIDER=sqlite, with NO Firebase env set. Proves:
//   - the owner is trusted on localhost with no token (open-localhost, D1),
//   - a locally-minted cv_ agent token authenticates against SQLite api_keys,
//   - the Phase-0 agent write policy (create + revise-own only) holds locally,
//   - provenance is recorded for local reads/writes and /provenance returns it.
//
// Run: npx tsx scripts/daemon-local-smoke.ts
//
// Critically does NOT load .env.local and explicitly deletes Firebase env, so a
// pass confirms the daemon never reaches for Firestore in local mode.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = mkdtempSync(join(tmpdir(), "cv-local-smoke-"));
const WS = "ws-local-smoke";

process.env.AUTH_PROVIDER = "local";
process.env.ORG_PROVIDER = "local";
process.env.STORAGE_PROVIDER = "sqlite";
// Deterministic embeddings — exercises the V8 semantic layer without the
// Nomic model download.
process.env.EMBED_BACKEND = "test";
process.env.RCOM_ROOT = ROOT;
process.env.RCOM_LOCAL_WS = WS;
// Prove no Firestore reliance: scrub anything that could let firebase-admin init.
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
delete process.env.FIRESTORE_DATABASE_ID;
delete process.env.ANTHROPIC_API_KEY;

import { EventBus } from "../src/events.js";
import { makeServer } from "../src/server.js";
import { makeAuthProvider } from "../src/auth/factory.js";
import { makeOrgProvider } from "../src/org/factory.js";
import { makeStorageProvider } from "../src/storage/factory.js";
import { setLocalApiKeyDb, createLocalApiKey } from "../src/auth/local_apikeys.js";
import type { Server } from "node:http";

const PORT = 17780;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
async function step(label: string, fn: () => Promise<unknown>) {
  process.stdout.write(`  ${label}... `);
  const t0 = Date.now();
  try { await fn(); console.log(`✓ ${Date.now() - t0}ms`); pass++; }
  catch (e) { console.log(`✗`); console.log(`    → ${(e as Error).message}`); fail++; }
}

// token === null → owner (open-localhost, no Authorization header).
async function req(method: string, path: string, token: string | null, body?: unknown) {
  const headers: Record<string, string> = { "X-Org-Id": WS, "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const r = await fetch(BASE + path, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
}

function assert(cond: boolean, msg: string) { if (!cond) throw new Error(msg); }

async function main() {
  console.log(`Local-vault HTTP smoke against ${BASE} (AUTH=local, ORG=local, no Firebase)\n`);
  const bus = new EventBus();
  const storageRes = await makeStorageProvider(bus);
  assert(!!storageRes.legacyDb, "local mode needs the SQLite handle");
  setLocalApiKeyDb(storageRes.legacyDb!);

  const app = makeServer({
    storage: storageRes.provider, storageKind: storageRes.kind,
    db: storageRes.legacyDb, blobs: storageRes.legacyBlobs,
    bus, auth: await makeAuthProvider(), org: await makeOrgProvider(),
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(PORT, "127.0.0.1", () => resolve(s));
  });

  // Mint a local agent key with the DEFAULT agent capability set.
  const AGENT = "agent-local-1";
  const { raw: agentToken } = createLocalApiKey({
    workspaceId: WS, actorId: AGENT, name: "Local Agent", memberType: "agent",
    grants: [
      { op: "read", pattern: `ctx://${WS}/**` },
      { op: "create", pattern: `ctx://${WS}/**` },
      { op: "update_own", pattern: `ctx://${WS}/**` },
    ],
  });

  const ownerDoc = `ctx://${WS}/notes/owner.md`;
  const agentDoc = `ctx://${WS}/notes/agent.md`;

  try {
    await step("GET /health (no Firebase)", async () => {
      const r = await req("GET", "/health", null);
      assert(r.status === 200 && r.body.ok === true, `health ${r.status}`);
      assert(r.body.storage.kind === "sqlite", "expected sqlite backend");
    });

    // ── Owner: open-localhost, no token ──────────────────────────────────────
    await step("owner POST /artifacts (no token)", async () => {
      const r = await req("POST", "/artifacts", null, {
        uri: ownerDoc, name: "Owner Note", content_type: "text/markdown",
        content: "# Owner Note\n\nWritten by the local owner.",
      });
      assert(r.status === 201 && r.body.version === 1, `got ${r.status}: ${JSON.stringify(r.body)}`);
    });
    await step("owner GET /artifacts (records read provenance)", async () => {
      const r = await req("GET", `/artifacts?uri=${ownerDoc}`, null);
      assert(r.status === 200 && typeof r.body.content === "string", `got ${r.status}`);
    });
    await step("owner GET /artifacts/list", async () => {
      const r = await req("GET", "/artifacts/list", null);
      assert(r.status === 200 && Array.isArray(r.body.artifacts) && r.body.artifacts.length >= 1, "no artifacts listed");
    });

    // ── Agent: locally-minted cv_ token, governed by create+revise-own ───────
    await step("agent POST /artifacts (create ✓)", async () => {
      const r = await req("POST", "/artifacts", agentToken, {
        uri: agentDoc, name: "Agent Note", content_type: "text/markdown",
        content: "# Agent Note\n\nWritten by a local agent.",
      });
      assert(r.status === 201 && r.body.version === 1, `got ${r.status}: ${JSON.stringify(r.body)}`);
    });
    await step("agent PUT own doc (revise-own ✓)", async () => {
      const r = await req("PUT", `/artifacts?uri=${agentDoc}`, agentToken, { content: "# Agent Note\n\nRevised." });
      assert(r.status === 200 && r.body.version === 2, `got ${r.status}: ${JSON.stringify(r.body)}`);
    });
    await step("agent PUT owner's doc → 403", async () => {
      const r = await req("PUT", `/artifacts?uri=${ownerDoc}`, agentToken, { content: "hijack" });
      assert(r.status === 403, `expected 403, got ${r.status}`);
    });
    await step("agent DELETE → 403", async () => {
      const r = await req("DELETE", `/artifacts?uri=${agentDoc}`, agentToken);
      assert(r.status === 403, `expected 403, got ${r.status}`);
    });
    await step("agent POST /move → 403", async () => {
      const r = await req("POST", "/artifacts/move", agentToken, {
        from_uri: agentDoc, to_uri: `ctx://${WS}/notes/moved.md`,
      });
      assert(r.status === 403, `expected 403, got ${r.status}`);
    });

    // ── Owner keeps full rights (write superset) ─────────────────────────────
    await step("owner PUT agent's doc (write superset ✓)", async () => {
      const r = await req("PUT", `/artifacts?uri=${agentDoc}`, null, { content: "# Agent Note\n\nOwner edit." });
      assert(r.status === 200, `expected 200, got ${r.status}: ${JSON.stringify(r.body)}`);
    });
    await step("owner DELETE owner doc ✓", async () => {
      const r = await req("DELETE", `/artifacts?uri=${ownerDoc}`, null);
      assert(r.status === 200 && typeof r.body.deleted_at === "string", `got ${r.status}`);
    });

    // ── Semantic layer (V8): hybrid search over the local vault ─────────────
    await step("hybrid search fuses keyword + vector lanes (V8)", async () => {
      await req("POST", "/artifacts", null, {
        uri: `ctx://${WS}/docs/pipeline.md`, name: "Pipeline runbook",
        content: "# Pipeline\nHow the kubernetes deployment pipeline ships to production.",
        content_type: "text/markdown",
      });
      // Post-commit embedding is async — poll until the vector lane sees it.
      let hit = false;
      for (let i = 0; i < 40 && !hit; i++) {
        const r = await req("GET", `/search?q=${encodeURIComponent("kubernetes deployment")}&mode=hybrid`, null);
        assert(r.status === 200, `got ${r.status}`);
        assert(r.body.mode === "hybrid", `mode ran as ${r.body.mode}, expected hybrid`);
        const top = r.body.hits?.[0];
        hit = top?.uri === `ctx://${WS}/docs/pipeline.md` && top.matched_in.includes("semantic");
        if (!hit) await new Promise((res) => setTimeout(res, 50));
      }
      assert(hit, "hybrid top hit never matched the semantic lane");
    });

    await step("vector mode ranks by embedding similarity", async () => {
      const r = await req("GET", `/search?q=${encodeURIComponent("kubernetes deployment")}&mode=vector`, null);
      assert(r.status === 200 && r.body.mode === "vector", `got ${r.status} mode=${r.body?.mode}`);
      assert(r.body.hits?.[0]?.uri === `ctx://${WS}/docs/pipeline.md`, "vector lane missed the doc");
    });

    // ── Provenance MUST be fully available in local mode ─────────────────────
    await step("GET /provenance returns rows (local, no Firestore)", async () => {
      const r = await req("GET", "/provenance", null);
      assert(r.status === 200 && Array.isArray(r.body.provenance), `got ${r.status}`);
      assert(r.body.provenance.length > 0, "expected provenance rows for local reads/writes");
      // org-scoped to ctx://local-smoke/%
      const allScoped = r.body.provenance.every((p: { artifact_uri: string }) =>
        p.artifact_uri.startsWith(`ctx://${WS}/`));
      assert(allScoped, "provenance leaked a non-local URI");
      const ops = new Set(r.body.provenance.map((p: { operation: string }) => p.operation));
      assert(ops.has("read"), "expected at least one read provenance row");
    });
  } finally {
    server.close();
    await storageRes.provider.close().catch(() => {});
    rmSync(ROOT, { recursive: true, force: true });
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error("FATAL:", e); process.exit(2); });

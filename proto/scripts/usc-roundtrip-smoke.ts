// USC Phase 1 smoke: write artifacts with full + default USC blocks, read back,
// assert every field round-trips identically.
//
// Run: npx tsx scripts/usc-roundtrip-smoke.ts
// Cleans up its own state on exit.

import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

import { MongoClient } from "mongodb";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoStorageProvider } from "../src/storage/mongo/provider.js";
import { FilesystemBlobBackend } from "../src/storage/mongo/blob_backend.js";
import { EventBus } from "../src/events.js";
import type { UscPrimitiveBlock } from "../src/storage/types.js";

const WS = "ws-usc-smoke";
const ACTOR = "uid-usc-smoke-human";
const OPERATOR = "op-usc-smoke";

let pass = 0, fail = 0;
async function step<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  process.stdout.write(`  ${label}... `);
  const t0 = Date.now();
  try { const out = await fn(); console.log(`✓ ${Date.now()-t0}ms`); pass++; return out; }
  catch (e) { console.log(`✗`); console.log(`    → ${(e as Error).message}`); fail++; return undefined; }
}

async function main() {
  const blobRoot = await mkdtemp(join(tmpdir(), "cv-usc-smoke-"));
  console.log(`USC Phase 1 smoke — ${process.env.MONGODB_URI?.replace(/:[^@/]+@/, ":***@")}`);
  console.log(`Blob root: ${blobRoot}\n`);

  const client = new MongoClient(process.env.MONGODB_URI!);
  await client.connect();
  const db = client.db(process.env.MONGODB_DB ?? "contextvault_db");
  // Safety guard (per 2026-05-18 incident): smoke workspace ids MUST start
  // with ws-smoke- or ws-usc-smoke-. Without this, cleanup using a bad WS
  // could accidentally widen and touch production. See sibling mongo-e2e-smoke.ts.
  if (!WS.startsWith("ws-smoke") && !WS.startsWith("ws-usc-smoke")) {
    throw new Error(`smoke workspace id must start with 'ws-smoke' or 'ws-usc-smoke' (got ${WS})`);
  }
  for (const c of ["artifacts","versions","edges","grants","actors","provenance","folder_metadata","idempotency_keys","agent_invocations","counters"]) {
    try { await db.collection(c).deleteMany({ workspace_id: WS }); } catch {}
  }

  const provider = new MongoStorageProvider({
    db, blobs: new FilesystemBlobBackend(blobRoot), events: new EventBus(),
  });
  await provider.init();

  // ── Setup: actor + grant ──────────────────────────────────────────────
  await step("setup: human actor + workspace grant", async () => {
    await provider.upsertActor(WS, { actor_id: ACTOR, actor_type: "human", name: "USC Tester", agent_class: null });
    await provider.upsertActor(WS, { actor_id: OPERATOR, actor_type: "operator", name: "USC Operator", agent_class: null });
    await provider.ensureGrant(WS, ACTOR, `ctx://${WS}/**`, ["read", "write"]);
    await provider.ensureGrant(WS, OPERATOR, `ctx://${WS}/**`, ["read", "write"]);
  });

  // ── Write 1: no USC passed → defaults synthesized ────────────────────
  const humanUri = `ctx://${WS}/notes/usc-default-human.md`;
  await step("write WITHOUT explicit usc → human actor → defaults to tier=cognitive", async () => {
    await provider.commitWrite(WS, {
      uri: humanUri,
      content: Buffer.from("# Test\nA human-authored note with default USC."),
      contentType: "text/markdown",
      authorId: ACTOR,
      create: { name: "Default-USC test (human)" },
    });
    const v = await provider.getVersion(WS, humanUri, 1);
    if (!v?.usc) throw new Error("expected usc to be populated by default");
    if (v.usc.tier !== "cognitive") throw new Error(`expected tier=cognitive, got ${v.usc.tier}`);
    if (v.usc.spatial !== null) throw new Error("expected spatial=null for default USC");
    if (v.usc.provenance.source_type !== "manual_upload") throw new Error(`expected source_type=manual_upload, got ${v.usc.provenance.source_type}`);
    if (v.usc.provenance.captured_by !== ACTOR) throw new Error("expected captured_by=actor");
  });

  // ── Write 2: operator (op- prefix) → tier auto = agent ───────────────
  const opUri = `ctx://${WS}/agent-actions/usc-default-agent.md`;
  await step("write WITHOUT explicit usc → operator actor → defaults to tier=agent", async () => {
    await provider.commitWrite(WS, {
      uri: opUri,
      content: Buffer.from("# Agent action\nAn operator-authored artifact."),
      contentType: "text/markdown",
      authorId: OPERATOR,
      create: { name: "Default-USC test (operator)" },
    });
    const v = await provider.getVersion(WS, opUri, 1);
    if (!v?.usc) throw new Error("expected usc populated");
    if (v.usc.tier !== "agent") throw new Error(`expected tier=agent for op- actor, got ${v.usc.tier}`);
    if (v.usc.provenance.source_type !== "agent_write") throw new Error(`expected source_type=agent_write, got ${v.usc.provenance.source_type}`);
  });

  // ── Write 3: caller-supplied full USC block (Slack-decision-style) ───
  const slackUri = `ctx://${WS}/slack-decisions/C123-1700000000.md`;
  const slackUsc: UscPrimitiveBlock = {
    spatial: { s: [10.0, 13.0, 0.0], frame: "ws-hq/main-conf", σs: 5.0 },
    temporal: { t: "2026-05-15T14:15:00Z", σt: 300 },
    provenance: {
      source_type: "slack_decision",
      source_uri: "https://acme.slack.com/archives/C123/p1700000000",
      derivation_chain: [{ primitive_identifier: "ctx://" + WS + "/calls/customer-x", platform: "contextvault", relation: "informed-by" }],
      fidelity: "high",
      captured_at: "2026-05-15T15:00:00Z",
      captured_by: OPERATOR,
    },
    tier: "cognitive",
  };
  await step("write WITH explicit usc (Slack-decision shape) round-trips", async () => {
    await provider.commitWrite(WS, {
      uri: slackUri,
      content: Buffer.from("# Decision\n\nWe will ship MFA on 2026-06-01."),
      contentType: "text/markdown",
      authorId: OPERATOR,
      create: { name: "Decision: MFA ship date" },
      usc: slackUsc,
    });
    const v = await provider.getVersion(WS, slackUri, 1);
    if (!v?.usc) throw new Error("usc missing on read-back");
    // Deep equality across the structured fields
    if (JSON.stringify(v.usc.spatial?.s) !== JSON.stringify(slackUsc.spatial!.s)) throw new Error("spatial.s mismatch");
    if (v.usc.spatial?.frame !== slackUsc.spatial!.frame) throw new Error("spatial.frame mismatch");
    if (v.usc.spatial?.σs !== slackUsc.spatial!.σs) throw new Error("spatial.σs mismatch");
    if (v.usc.temporal.t !== slackUsc.temporal.t) throw new Error("temporal.t mismatch");
    if (v.usc.temporal.σt !== slackUsc.temporal.σt) throw new Error("temporal.σt mismatch");
    if (v.usc.provenance.source_type !== "slack_decision") throw new Error("source_type mismatch");
    if (v.usc.provenance.fidelity !== "high") throw new Error("fidelity mismatch");
    if (v.usc.provenance.derivation_chain?.[0].relation !== "informed-by") throw new Error("derivation_chain[0].relation mismatch");
    if (v.usc.tier !== "cognitive") throw new Error("tier mismatch");
  });

  // ── Update via updateVersionMetadata + usc patch ─────────────────────
  await step("updateVersionMetadata can patch usc fields", async () => {
    const patched: UscPrimitiveBlock = {
      ...slackUsc,
      provenance: { ...slackUsc.provenance, fidelity: "medium" }, // downgrade
    };
    const ok = await provider.updateVersionMetadata(WS, slackUri, 1, { usc: patched });
    if (!ok) throw new Error("update returned false");
    const v = await provider.getVersion(WS, slackUri, 1);
    if (v?.usc?.provenance.fidelity !== "medium") throw new Error("usc.fidelity did not update");
  });

  // ── Workspace isolation: USC primitives never cross workspaces ───────
  await step("USC primitives respect workspace boundaries", async () => {
    const otherWs = "ws-usc-smoke-other";
    try {
      // Same uri shape but different workspace — must throw on the URI check
      await provider.getVersion(otherWs, slackUri, 1);
      throw new Error("expected cross-workspace fetch to throw");
    } catch (e) {
      if (!/mismatch/.test((e as Error).message)) throw e;
    }
  });

  // ── Mongo index check ─────────────────────────────────────────────────
  await step("usc tier+temporal index exists", async () => {
    const indexes = await db.collection("versions").indexes();
    const has = indexes.some((i) => i.name === "ws_usc_tier_time");
    if (!has) throw new Error("ws_usc_tier_time index missing");
  });

  // ── Phase 3: cross-tier USC query ─────────────────────────────────────
  await step("uscQuery returns USC-shaped hits with match scores", async () => {
    const hits = await provider.uscQuery(WS, {
      actorId: ACTOR,
      tier: "cognitive",
      temporal: { t_q: "2026-05-15T14:15:00Z", r_t: 86400 * 7 }, // 7-day window
      limit: 10,
    });
    if (hits.length === 0) throw new Error("expected at least one hit");
    for (const h of hits) {
      if (!h.primitive.usc?.temporal && !h.primitive.temporal) throw new Error("hit missing temporal");
      if (typeof h.match_score !== "number" || h.match_score <= 0) throw new Error("invalid match_score");
      if (h.primitive.tier !== "cognitive") throw new Error(`tier filter leaked: got ${h.primitive.tier}`);
    }
  });
  await step("uscQuery with tier=agent isolates agent-tier writes", async () => {
    const hits = await provider.uscQuery(WS, {
      actorId: ACTOR, tier: "agent", limit: 10,
    });
    // We wrote opUri with default tier=agent; it should appear here
    if (!hits.some((h) => h.primitive.tier === "agent")) throw new Error("no agent-tier hits found");
  });
  await step("uscQuery enforces workspace_id (cross-tenant query returns 0)", async () => {
    const hits = await provider.uscQuery("ws-usc-smoke-other", {
      actorId: ACTOR, tier: "cognitive", limit: 10,
    });
    if (hits.length !== 0) throw new Error(`cross-tenant query leaked ${hits.length} hits`);
  });

  // ── Cleanup ──────────────────────────────────────────────────────────
  for (const c of ["artifacts","versions","edges","grants","actors","provenance"]) {
    try { await db.collection(c).deleteMany({ workspace_id: WS }); } catch {}
  }
  await client.close();
  await rm(blobRoot, { recursive: true, force: true });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error("FATAL:", e); process.exit(2); });

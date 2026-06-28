// End-to-end policy test against the real SqliteStorageProvider: proves the
// "agents = create + revise-own" rule holds at the storage/permission layer and
// that legacy "write" api-key grants get downgraded by projectGrants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "./db.js";
import { BlobStore } from "./blobstore.js";
import { EventBus } from "./events.js";
import { SqliteStorageProvider } from "./storage/sqlite/provider.js";
import { projectGrants } from "./auth/apikey.js";

const WS = "ws-test";
const PATTERN = "ctx://ws-test/**";

function makeProvider() {
  const root = mkdtempSync(join(tmpdir(), "cv-policy-"));
  const db = openDb(join(root, "ctx.sqlite"));
  const blobs = new BlobStore(join(root, "blobs"));
  const provider = new SqliteStorageProvider({ db, blobs, events: new EventBus() });
  return { provider, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

async function seedActor(p: SqliteStorageProvider, id: string, type: "human" | "agent", ops: string[]) {
  await p.upsertActor(WS, { actor_id: id, actor_type: type, name: id, agent_class: null });
  await p.ensureGrant(WS, id, PATTERN, ops as never);
}

// Mirrors the PUT decision composition in routes/artifacts.ts.
async function canRevise(p: SqliteStorageProvider, actor: string, uri: string): Promise<boolean> {
  const canAny = (await p.can(WS, actor, uri, "update_any")).allowed;
  if (canAny) return true;
  const canOwn = (await p.can(WS, actor, uri, "update_own")).allowed;
  if (!canOwn) return false;
  const creator = await p.getArtifactCreator(WS, uri);
  return creator === actor;
}

test("agent can create + revise-own but not edit others, delete, or move", async () => {
  const { provider: p, cleanup } = makeProvider();
  try {
    await seedActor(p, "human-1", "human", ["read", "write"]);
    await seedActor(p, "agent-1", "agent", ["read", "create", "update_own"]);
    await seedActor(p, "agent-2", "agent", ["read", "create", "update_own"]);

    const agentDoc = "ctx://ws-test/eng/agent-doc";
    const humanDoc = "ctx://ws-test/eng/human-doc";
    await p.commitWrite(WS, { uri: agentDoc, content: Buffer.from("a"), contentType: "text/plain", authorId: "agent-1", create: { name: "agent-doc" } });
    await p.commitWrite(WS, { uri: humanDoc, content: Buffer.from("h"), contentType: "text/plain", authorId: "human-1", create: { name: "human-doc" } });

    // create
    assert.equal((await p.can(WS, "agent-1", "ctx://ws-test/eng/new", "create")).allowed, true);
    // revise own
    assert.equal(await canRevise(p, "agent-1", agentDoc), true);
    // revise human's doc — denied
    assert.equal(await canRevise(p, "agent-1", humanDoc), false);
    // revise another agent's doc — denied
    assert.equal(await canRevise(p, "agent-2", agentDoc), false);
    // delete + move — denied for agents
    assert.equal((await p.can(WS, "agent-1", agentDoc, "delete")).allowed, false);
    assert.equal((await p.can(WS, "agent-1", agentDoc, "move")).allowed, false);

    // human keeps full rights via the write superset
    assert.equal(await canRevise(p, "human-1", agentDoc), true);
    assert.equal((await p.can(WS, "human-1", humanDoc, "delete")).allowed, true);
    assert.equal((await p.can(WS, "human-1", humanDoc, "move")).allowed, true);

    // creator lookup
    assert.equal(await p.getArtifactCreator(WS, agentDoc), "agent-1");
  } finally {
    cleanup();
  }
});

test("replaceActorGrants removes revoked capabilities (not additive)", async () => {
  const { provider: p, cleanup } = makeProvider();
  try {
    await p.upsertActor(WS, { actor_id: "agent-x", actor_type: "agent", name: "x", agent_class: null });
    // Start broad: create + update_any + delete.
    await p.replaceActorGrants(WS, "agent-x", [{ pattern: PATTERN, ops: ["read", "create", "update_own", "update_any", "delete"] }]);
    assert.equal((await p.can(WS, "agent-x", "ctx://ws-test/eng/d", "delete")).allowed, true);
    // Narrow to create + revise-own only — delete/update_any must disappear.
    await p.replaceActorGrants(WS, "agent-x", [{ pattern: PATTERN, ops: ["read", "create", "update_own"] }]);
    assert.equal((await p.can(WS, "agent-x", "ctx://ws-test/eng/d", "delete")).allowed, false);
    assert.equal((await p.can(WS, "agent-x", "ctx://ws-test/eng/d", "update_any")).allowed, false);
    assert.equal((await p.can(WS, "agent-x", "ctx://ws-test/eng/d", "create")).allowed, true);
    // Empty set clears all grants.
    await p.replaceActorGrants(WS, "agent-x", []);
    assert.equal((await p.can(WS, "agent-x", "ctx://ws-test/eng/d", "create")).allowed, false);
  } finally {
    cleanup();
  }
});

test("projectGrants downgrades a legacy 'write' api-key grant to create + update_own", async () => {
  const { provider: p, cleanup } = makeProvider();
  try {
    await projectGrants(p, WS, "legacy-agent", [
      { op: "read" as never, pattern: PATTERN },
      { op: "write" as never, pattern: PATTERN },
    ], "Legacy Agent", "agent");

    const doc = "ctx://ws-test/eng/legacy-doc";
    await p.commitWrite(WS, { uri: doc, content: Buffer.from("x"), contentType: "text/plain", authorId: "legacy-agent", create: { name: "legacy-doc" } });

    assert.equal((await p.can(WS, "legacy-agent", "ctx://ws-test/eng/new", "create")).allowed, true);
    assert.equal(await canRevise(p, "legacy-agent", doc), true); // own doc
    assert.equal((await p.can(WS, "legacy-agent", doc, "update_any")).allowed, false);
    assert.equal((await p.can(WS, "legacy-agent", doc, "delete")).allowed, false);
    assert.equal((await p.can(WS, "legacy-agent", doc, "move")).allowed, false);
  } finally {
    cleanup();
  }
});

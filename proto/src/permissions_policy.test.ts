import { test } from "node:test";
import assert from "node:assert/strict";
import {
  grantSatisfies,
  expandAgentGrantOp,
  WRITE_FAMILY,
  DEFAULT_AGENT_OPS,
  capabilitiesToOps,
  opsToCapabilities,
} from "./permissions_policy.js";

test("admin grant satisfies every op", () => {
  for (const op of ["read", "create", "update_own", "update_any", "delete", "move", "edge_write"] as const) {
    assert.equal(grantSatisfies(["admin"], op), true, `admin should satisfy ${op}`);
  }
});

test("broad write grant is a superset of the whole write family", () => {
  for (const op of WRITE_FAMILY) {
    assert.equal(grantSatisfies(["read", "write"], op), true, `write should satisfy ${op}`);
  }
  assert.equal(grantSatisfies(["read", "write"], "read"), true);
});

test("write grant does NOT satisfy edge_write (out of the write family)", () => {
  assert.equal(grantSatisfies(["read", "write"], "edge_write"), false);
});

test("default agent ops = create + revise-own, nothing destructive", () => {
  const ops = DEFAULT_AGENT_OPS;
  assert.equal(grantSatisfies(ops, "create"), true);
  assert.equal(grantSatisfies(ops, "update_own"), true);
  assert.equal(grantSatisfies(ops, "read"), true);
  assert.equal(grantSatisfies(ops, "update_any"), false);
  assert.equal(grantSatisfies(ops, "delete"), false);
  assert.equal(grantSatisfies(ops, "move"), false);
});

test("exact granular grant satisfies only itself", () => {
  assert.equal(grantSatisfies(["update_any"], "update_any"), true);
  assert.equal(grantSatisfies(["update_any"], "delete"), false);
});

test("expandAgentGrantOp downgrades legacy write to create + update_own", () => {
  assert.deepEqual(expandAgentGrantOp("write"), ["create", "update_own"]);
});

test("expandAgentGrantOp passes read + explicit granular ops through", () => {
  assert.deepEqual(expandAgentGrantOp("read"), ["read"]);
  assert.deepEqual(expandAgentGrantOp("update_any"), ["update_any"]);
  assert.deepEqual(expandAgentGrantOp("delete"), ["delete"]);
});

test("capabilitiesToOps: update_any implies update_own", () => {
  const ops = capabilitiesToOps({
    read: true, create: true, update_own: false, update_any: true, delete: false, move: false,
  });
  assert.ok(ops.includes("update_own"));
  assert.ok(ops.includes("update_any"));
  assert.ok(!ops.includes("delete"));
});

test("default agent capabilities round-trip through ops", () => {
  const caps = { read: true, create: true, update_own: true, update_any: false, delete: false, move: false };
  const ops = capabilitiesToOps(caps);
  assert.deepEqual(opsToCapabilities(ops), caps);
});

test("opsToCapabilities reflects a broad write grant as all-true", () => {
  assert.deepEqual(opsToCapabilities(["read", "write"]), {
    read: true, create: true, update_own: true, update_any: true, delete: true, move: true,
  });
});

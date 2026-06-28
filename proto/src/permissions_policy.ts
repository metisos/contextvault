// Pure permission-policy helpers shared by BOTH storage backends.
//
// This module has NO database or backend dependency — it only knows about the
// Operation type. Both the SQLite can() (proto/src/permissions.ts) and the
// Mongo can() (MongoStorageProvider) import these so the grant-matching rule is
// identical across backends.
//
// Background: the artifact write path is split into granular ops so agents can
// be governed independently of humans:
//   - create       — write a brand-new artifact (URI must not already exist)
//   - update_own    — add a new version to an artifact this actor created
//   - update_any    — add a new version to ANY artifact (incl. others')
//   - delete        — soft-delete an artifact
//   - move          — move / rename an artifact
//
// A broad "write" (or "admin") grant is a SUPERSET of the whole write family, so
// existing human grants (read,write on ctx://{org}/**) keep full access with no
// migration. Agents are downgraded at projection time (see expandAgentGrantOp).

import type { Operation } from "./types.js";

/** Artifact write-family ops that a broad "write" (or "admin") grant satisfies. */
export const WRITE_FAMILY: readonly Operation[] = [
  "create",
  "update_own",
  "update_any",
  "delete",
  "move",
];

/** Capability set an agent receives by default: create new + revise its own docs. */
export const DEFAULT_AGENT_OPS: readonly Operation[] = ["read", "create", "update_own"];

/** True if a grant carrying `grantOps` satisfies a request for `requested`. */
export function grantSatisfies(grantOps: readonly string[], requested: Operation): boolean {
  if (grantOps.includes("admin")) return true;
  if (grantOps.includes(requested)) return true;
  // A broad "write" grant covers every artifact write-family op.
  if ((WRITE_FAMILY as readonly string[]).includes(requested) && grantOps.includes("write")) {
    return true;
  }
  return false;
}

/**
 * Translate one API-key grant op into the storage-layer ops an AGENT/OPERATOR
 * receives. A legacy bare "write" means the default agent capability set —
 * create + revise-own — so already-issued keys become governed with no data
 * migration. "read" and explicit granular ops (set via the permissions UI) pass
 * through untouched. Grant an agent update_any / delete / move explicitly to
 * widen it.
 */
export function expandAgentGrantOp(op: string): Operation[] {
  if (op === "write") return ["create", "update_own"];
  return [op as Operation];
}

// ─── Capability <-> ops mapping (used by the permissions editor) ─────────────

/** The toggleable capabilities surfaced in the permissions UI / CLI. */
export interface AgentCapabilities {
  read: boolean;
  create: boolean;
  update_own: boolean;
  update_any: boolean;
  delete: boolean;
  move: boolean;
}

/** The capability ops in display order. */
export const CAPABILITY_OPS: readonly (keyof AgentCapabilities)[] = [
  "read",
  "create",
  "update_own",
  "update_any",
  "delete",
  "move",
];

/** Effective capabilities for a stored grant op-set (write/admin expand). */
export function opsToCapabilities(grantOps: readonly string[]): AgentCapabilities {
  return {
    read: grantSatisfies(grantOps, "read"),
    create: grantSatisfies(grantOps, "create"),
    update_own: grantSatisfies(grantOps, "update_own"),
    update_any: grantSatisfies(grantOps, "update_any"),
    delete: grantSatisfies(grantOps, "delete"),
    move: grantSatisfies(grantOps, "move"),
  };
}

/** Concrete granular ops to persist for a capability set. update_any implies
 *  update_own (you can edit anything, including your own). */
export function capabilitiesToOps(c: AgentCapabilities): Operation[] {
  const ops: Operation[] = [];
  if (c.read) ops.push("read");
  if (c.create) ops.push("create");
  if (c.update_own || c.update_any) ops.push("update_own");
  if (c.update_any) ops.push("update_any");
  if (c.delete) ops.push("delete");
  if (c.move) ops.push("move");
  return ops;
}

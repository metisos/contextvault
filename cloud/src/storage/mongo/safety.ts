// Multi-tenant safety helpers — the defense-in-depth layer.
//
// Every document returned from Mongo is asserted against the requested
// workspace_id at the StorageProvider boundary. If a bug ever slipped a
// missing `workspace_id` filter into a query, this throws BEFORE the data
// reaches the caller. Loud failure beats silent cross-tenant data leak.
//
// Use these wrappers in MongoStorageProvider methods — never raw .find()
// or .findOne() return values.

import { parseUri } from "contextvault-daemon/types";

export class CrossTenantViolation extends Error {
  constructor(
    public expected: string,
    public actual: unknown,
    public context: string,
  ) {
    super(
      `cross-tenant violation in ${context}: expected workspace_id=${expected}, got ${JSON.stringify(actual)}`,
    );
    this.name = "CrossTenantViolation";
  }
}

/** Throw if doc.workspace_id !== expected. Returns doc unchanged. */
export function ensureWorkspace<T extends { workspace_id?: unknown }>(
  expected: string,
  doc: T,
  context: string,
): T {
  if (doc.workspace_id !== expected) {
    throw new CrossTenantViolation(expected, doc.workspace_id, context);
  }
  return doc;
}

/** Apply ensureWorkspace to every doc in an array. */
export function ensureWorkspaceAll<T extends { workspace_id?: unknown }>(
  expected: string,
  docs: T[],
  context: string,
): T[] {
  for (const d of docs) ensureWorkspace(expected, d, context);
  return docs;
}

/** Throw if the URI's org segment doesn't match the workspaceId. */
export function assertWorkspaceUri(workspaceId: string, uri: string): void {
  const parsed = parseUri(uri);
  if (parsed.org !== workspaceId) {
    throw new Error(`workspace_id mismatch: expected ${workspaceId}, got ${parsed.org} (uri=${uri})`);
  }
}

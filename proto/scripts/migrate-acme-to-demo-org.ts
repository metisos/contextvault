// One-shot migration: rewrites every ctx://acme/... reference in the daemon's
// SQLite to ctx://ws-demo-acme/...  Idempotent: re-running after a successful
// migration is a no-op. Safe to run on an empty store too.
//
// Run with:
//   RCOM_ROOT=/path/to/.rcom npx tsx proto/scripts/migrate-acme-to-demo-org.ts
//
// Tables touched: artifacts, versions, edges, provenance, grants.
// Foreign keys are temporarily suspended for the rewrite — required because
// (versions.uri → artifacts.uri) is ON DELETE CASCADE and an UPDATE on the
// PK won't propagate. We re-enable FK enforcement at the end and run a
// quick integrity check.
//
// Demo read-only protection is enforced at the middleware level
// (orgMiddleware checks org.isDemo + write method). This script does NOT
// revoke grants — the middleware short-circuits writes before grant checks.

import { join } from "node:path";
import { openDb } from "../src/db.js";

const SOURCE_ORG = "acme";
const TARGET_ORG = "ws-demo-acme";
const SOURCE_PREFIX = `ctx://${SOURCE_ORG}/`;
const TARGET_PREFIX = `ctx://${TARGET_ORG}/`;

function rewrite(s: string): string {
  return s.startsWith(SOURCE_PREFIX) ? TARGET_PREFIX + s.slice(SOURCE_PREFIX.length) : s;
}

function main() {
  const root = process.env.RCOM_ROOT ?? join(process.cwd(), ".rcom");
  const dbPath = join(root, "ctx.sqlite");
  console.log(`[migrate] opening ${dbPath}`);
  const db = openDb(dbPath);

  const counts = {
    artifacts: db.prepare(`SELECT COUNT(*) AS n FROM artifacts WHERE uri LIKE ?`).get(SOURCE_PREFIX + "%") as { n: number },
    versions: db.prepare(`SELECT COUNT(*) AS n FROM versions WHERE uri LIKE ?`).get(SOURCE_PREFIX + "%") as { n: number },
    edges: db.prepare(`SELECT COUNT(*) AS n FROM edges WHERE source_uri LIKE ? OR target_uri LIKE ?`).get(SOURCE_PREFIX + "%", SOURCE_PREFIX + "%") as { n: number },
    provenance: db.prepare(`SELECT COUNT(*) AS n FROM provenance WHERE artifact_uri LIKE ?`).get(SOURCE_PREFIX + "%") as { n: number },
    grants: db.prepare(`SELECT COUNT(*) AS n FROM grants WHERE artifact_pattern LIKE ?`).get(SOURCE_PREFIX + "%") as { n: number },
  };
  const total =
    counts.artifacts.n + counts.versions.n + counts.edges.n + counts.provenance.n + counts.grants.n;

  if (total === 0) {
    console.log(`[migrate] no rows match ${SOURCE_PREFIX}* — already migrated or empty store; exiting`);
    db.close();
    return;
  }

  console.log(`[migrate] rows to rewrite:`);
  for (const [k, v] of Object.entries(counts)) console.log(`  ${k.padEnd(12)} ${v.n}`);

  db.pragma("foreign_keys = OFF");
  const tx = db.transaction(() => {
    const allArtifacts = db.prepare(`SELECT uri FROM artifacts WHERE uri LIKE ?`).all(SOURCE_PREFIX + "%") as Array<{ uri: string }>;
    for (const { uri } of allArtifacts) {
      const next = rewrite(uri);
      db.prepare(`UPDATE artifacts SET uri = ? WHERE uri = ?`).run(next, uri);
      db.prepare(`UPDATE versions SET uri = ? WHERE uri = ?`).run(next, uri);
      db.prepare(`UPDATE provenance SET artifact_uri = ? WHERE artifact_uri = ?`).run(next, uri);
      // edges where this uri is source or target
      db.prepare(`UPDATE edges SET source_uri = ? WHERE source_uri = ?`).run(next, uri);
      db.prepare(`UPDATE edges SET target_uri = ? WHERE target_uri = ?`).run(next, uri);
    }
    // Grants: rewrite any artifact_pattern that starts with ctx://acme/
    const grantRows = db.prepare(`SELECT id, artifact_pattern FROM grants WHERE artifact_pattern LIKE ?`).all(SOURCE_PREFIX + "%") as Array<{ id: number; artifact_pattern: string }>;
    for (const g of grantRows) {
      db.prepare(`UPDATE grants SET artifact_pattern = ? WHERE id = ?`).run(rewrite(g.artifact_pattern), g.id);
    }
  });
  tx();
  db.pragma("foreign_keys = ON");

  const integrity = db.pragma("foreign_key_check") as Array<unknown>;
  if (integrity.length > 0) {
    console.error(`[migrate] FK integrity check failed after rewrite:`, integrity);
    process.exitCode = 1;
    db.close();
    return;
  }

  const remaining = db.prepare(`SELECT COUNT(*) AS n FROM artifacts WHERE uri LIKE ?`).get(SOURCE_PREFIX + "%") as { n: number };
  console.log(`[migrate] done. remaining ${SOURCE_PREFIX}* artifacts: ${remaining.n} (expected 0)`);
  db.close();
}

main();

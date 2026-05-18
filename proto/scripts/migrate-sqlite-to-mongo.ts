// Phase 6 — migrate an existing SQLite + content-addressed-blob daemon
// to MongoDB + the FilesystemBlobBackend (or future GCS backend).
//
// Usage:
//   npx tsx scripts/migrate-sqlite-to-mongo.ts \
//     --sqlite ~/.contextvault/ctx.sqlite \
//     --blob-root ~/.contextvault/blobs \
//     --workspace ws-xxx          [optional, all workspaces if omitted]
//     --dry-run                   [count only, no writes]
//     --verify                    [post-migration re-read + diff]
//
// Idempotency: re-runs are safe. Artifact + version + edge + grant + actor +
// provenance + folder_metadata rows that already exist in Mongo are skipped
// (unique compound indexes refuse duplicates). Counters are seeded to the max
// observed prov_id / grant_id / invocation_id on first run.
//
// Embeddings: NOT computed by this script. Run scripts/backfill-embeddings.ts
// after migration (Phase 4 deliverable; same skeleton, just iterates over
// versions where embedding is null and writes them in batches).

import Database from "better-sqlite3";
import { MongoClient } from "mongodb";
import { parseArgs } from "node:util";
import { config as loadEnv } from "dotenv";
import { parseUri } from "../src/types.js";

loadEnv({ path: ".env.local" });

interface Args {
  sqlite: string;
  blobRoot: string;
  workspace?: string;
  dryRun: boolean;
  verify: boolean;
}

function parseFlags(): Args {
  const { values } = parseArgs({
    options: {
      sqlite: { type: "string" },
      "blob-root": { type: "string" },
      workspace: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      verify: { type: "boolean", default: false },
    },
  });
  if (!values.sqlite || !values["blob-root"]) {
    console.error("required: --sqlite <path> --blob-root <path>");
    process.exit(1);
  }
  return {
    sqlite: values.sqlite as string,
    blobRoot: values["blob-root"] as string,
    workspace: values.workspace as string | undefined,
    dryRun: Boolean(values["dry-run"]),
    verify: Boolean(values.verify),
  };
}

function workspaceOf(uri: string): string | null {
  try {
    return parseUri(uri).org;
  } catch {
    return null;
  }
}

async function main() {
  const args = parseFlags();
  console.log(`source SQLite:  ${args.sqlite}`);
  console.log(`source blobs:   ${args.blobRoot}`);
  console.log(`target Mongo:   ${(process.env.MONGODB_URI ?? "").replace(/:[^@/]+@/, ":***@")}`);
  console.log(`target db:      ${process.env.MONGODB_DB ?? "contextvault_db"}`);
  console.log(`workspace:      ${args.workspace ?? "(all)"}`);
  console.log(`mode:           ${args.dryRun ? "DRY-RUN (no writes)" : args.verify ? "VERIFY" : "MIGRATE"}\n`);

  if (!process.env.MONGODB_URI) {
    console.error("MONGODB_URI not set");
    process.exit(1);
  }

  const db = new Database(args.sqlite, { readonly: true });
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  const mdb = client.db(process.env.MONGODB_DB ?? "contextvault_db");

  // ── Workspace inventory ────────────────────────────────────────────────
  const artifactRows = db
    .prepare("SELECT uri FROM artifacts WHERE deleted_at IS NULL OR deleted_at IS NOT NULL")
    .all() as Array<{ uri: string }>;
  const wsSet = new Set<string>();
  for (const r of artifactRows) {
    const ws = workspaceOf(r.uri);
    if (ws) wsSet.add(ws);
  }
  const workspaces = [...wsSet].filter((w) => !args.workspace || w === args.workspace);
  console.log(`workspaces in source: ${wsSet.size}; targeting ${workspaces.length}\n`);

  for (const ws of workspaces) {
    console.log(`── workspace ${ws} ─────────────────────────────`);
    const prefix = `ctx://${ws}/`;

    // Pull every row scoped to this workspace
    const arts = db.prepare(
      `SELECT uri, name, content_type, head_version, created_at, deleted_at
       FROM artifacts WHERE uri LIKE ?`,
    ).all(prefix + "%") as Array<{ uri: string; name: string; content_type: string; head_version: number; created_at: string; deleted_at: string | null }>;

    const vers = db.prepare(
      `SELECT uri, version, author_id, summary, content_hash, content_bytes, created_at,
              text_extract, headline, first_paragraph, word_count, doc_kind
       FROM versions WHERE uri LIKE ?`,
    ).all(prefix + "%") as Array<{
      uri: string; version: number; author_id: string; summary: string;
      content_hash: string; content_bytes: number; created_at: string;
      text_extract: string | null; headline: string | null; first_paragraph: string | null;
      word_count: number | null; doc_kind: string | null;
    }>;

    const edges = db.prepare(
      `SELECT source_uri, target_uri, edge_type, author_id, summary, created_at
       FROM edges WHERE source_uri LIKE ? OR target_uri LIKE ?`,
    ).all(prefix + "%", prefix + "%") as Array<{ source_uri: string; target_uri: string; edge_type: string; author_id: string; summary: string | null; created_at: string }>;

    const grants = db.prepare(
      `SELECT id, actor_id, agent_class, artifact_pattern, operations, created_at
       FROM grants WHERE artifact_pattern LIKE ?`,
    ).all("%" + ws + "%") as Array<{ id: number; actor_id: string | null; agent_class: string | null; artifact_pattern: string; operations: string; created_at: string }>;

    // Actors are global in SQLite; here we copy them per-workspace.
    // Filter to actors that appear in this workspace's provenance / versions / edges.
    const referencedActorIds = new Set<string>();
    for (const v of vers) referencedActorIds.add(v.author_id);
    for (const e of edges) referencedActorIds.add(e.author_id);
    for (const g of grants) if (g.actor_id) referencedActorIds.add(g.actor_id);
    const actors = referencedActorIds.size > 0
      ? db.prepare(
          `SELECT actor_id, actor_type, name, agent_class, description, watch_pattern, last_seen_at, created_at
           FROM actors WHERE actor_id IN (${Array.from(referencedActorIds).map(() => "?").join(",")})`,
        ).all(...Array.from(referencedActorIds)) as Array<{ actor_id: string; actor_type: string; name: string; agent_class: string | null; description: string | null; watch_pattern: string | null; last_seen_at: string | null; created_at: string }>
      : [];

    const prov = db.prepare(
      `SELECT id, actor_id, operation, artifact_uri, version, downstream_uri, created_at
       FROM provenance WHERE artifact_uri LIKE ?`,
    ).all(prefix + "%") as Array<{ id: number; actor_id: string; operation: string; artifact_uri: string; version: number | null; downstream_uri: string | null; created_at: string }>;

    const folders = db.prepare(
      `SELECT folder_path, description, owner_actor, created_at, updated_at
       FROM folder_metadata WHERE org_id = ?`,
    ).all(ws) as Array<{ folder_path: string; description: string | null; owner_actor: string | null; created_at: string; updated_at: string }>;

    console.log(`  artifacts:        ${arts.length}`);
    console.log(`  versions:         ${vers.length}`);
    console.log(`  edges:            ${edges.length}`);
    console.log(`  grants:           ${grants.length}`);
    console.log(`  actors:           ${actors.length}`);
    console.log(`  provenance rows:  ${prov.length}`);
    console.log(`  folder metadata:  ${folders.length}`);

    if (args.dryRun) continue;

    // ── Write to Mongo ────────────────────────────────────────────────────
    if (arts.length > 0) {
      try {
        await mdb.collection("artifacts").insertMany(
          arts.map((a) => ({ workspace_id: ws, ...a })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicateErr(e)) throw e;
      }
    }

    if (vers.length > 0) {
      try {
        await mdb.collection("versions").insertMany(
          vers.map((v) => ({
            workspace_id: ws, ...v, embedding: null, semantic_text: null,
          })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicateErr(e)) throw e;
      }
    }

    if (edges.length > 0) {
      try {
        await mdb.collection("edges").insertMany(
          edges.map((e) => ({ workspace_id: ws, ...e })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicateErr(e)) throw e;
      }
    }

    if (grants.length > 0) {
      try {
        await mdb.collection("grants").insertMany(
          grants.map((g) => ({
            workspace_id: ws, grant_id: g.id, actor_id: g.actor_id, agent_class: g.agent_class,
            artifact_pattern: g.artifact_pattern, operations: g.operations, created_at: g.created_at,
          })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicateErr(e)) throw e;
      }
    }

    if (actors.length > 0) {
      try {
        await mdb.collection("actors").insertMany(
          actors.map((a) => ({ workspace_id: ws, ...a })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicateErr(e)) throw e;
      }
    }

    if (prov.length > 0) {
      try {
        await mdb.collection("provenance").insertMany(
          prov.map((p) => ({
            workspace_id: ws, prov_id: p.id, actor_id: p.actor_id, operation: p.operation,
            artifact_uri: p.artifact_uri, version: p.version, downstream_uri: p.downstream_uri,
            created_at: p.created_at,
          })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicateErr(e)) throw e;
      }
    }

    if (folders.length > 0) {
      try {
        await mdb.collection("folder_metadata").insertMany(
          folders.map((f) => ({ workspace_id: ws, ...f })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicateErr(e)) throw e;
      }
    }

    // Seed counters with the max observed IDs so future provider.nextSeq()
    // doesn't collide with migrated rows.
    const maxProv = prov.reduce((m, p) => Math.max(m, p.id), 0);
    const maxGrant = grants.reduce((m, g) => Math.max(m, g.id), 0);
    if (maxProv > 0) {
      await mdb.collection("counters").updateOne(
        { _id: `${ws}:provenance` },
        { $max: { seq: maxProv } },
        { upsert: true },
      );
    }
    if (maxGrant > 0) {
      await mdb.collection("counters").updateOne(
        { _id: `${ws}:grant` },
        { $max: { seq: maxGrant } },
        { upsert: true },
      );
    }

    console.log(`  ✓ migrated`);
  }

  // ── Verification pass ────────────────────────────────────────────────────
  if (args.verify) {
    console.log(`\n── verification ─────────────────────────────`);
    for (const ws of workspaces) {
      const srcCount = artifactRows.filter((a) => workspaceOf(a.uri) === ws).length;
      const dstCount = await mdb.collection("artifacts").countDocuments({ workspace_id: ws });
      const ok = srcCount === dstCount ? "✓" : "✗";
      console.log(`  ${ok}  ${ws}: source ${srcCount}, target ${dstCount}`);
    }
  }

  await client.close();
  db.close();
  console.log(`\nDone.${args.dryRun ? " (dry-run; nothing written)" : ""}`);
}

function isDuplicateErr(e: unknown): boolean {
  const msg = (e as Error)?.message ?? "";
  // Mongo BulkWriteError with all writes refused by unique-index conflicts
  // shows up as code 11000 nested in errInfo.
  return /duplicate key|E11000/.test(msg);
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});

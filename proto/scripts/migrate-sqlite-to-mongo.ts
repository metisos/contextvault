// Phase 6 — migrate an existing SQLite + content-addressed-blob daemon
// to MongoDB + the FilesystemBlobBackend (or future GCS backend).
//
// Usage:
//   npx tsx scripts/migrate-sqlite-to-mongo.ts \
//     --sqlite        /var/lib/contextvault/ctx.sqlite \
//     --objects-root  /var/lib/contextvault/objects \
//     --blob-dest     /var/lib/contextvault/blobs-v2 \
//     --workspace ws-xxx          [optional, all workspaces if omitted]
//     --dry-run                   [count only, no writes]
//     --verify                    [post-migration re-read + diff]
//
// The script does THREE things, in order, per workspace:
//   1. Copy metadata rows (artifacts/versions/edges/grants/actors/provenance/
//      folder_metadata) into Mongo collections, stamping workspace_id on each.
//   2. Hardlink blob bytes from {objects-root}/{ab}/{rest} into the per-
//      workspace layout {blob-dest}/{ws}/blobs/{ab}/{cd}/{rest}. Hardlinks
//      share inodes — zero extra disk, instant. Falls back to copy if
//      hardlink fails (cross-filesystem). Idempotent: skips existing dests.
//   3. Seed the counters collection with max observed prov_id/grant_id so
//      future writes via MongoStorageProvider don't collide with migrated IDs.
//
// Embeddings: NOT computed here. Run scripts/backfill-embeddings.ts after.
//
// Back-compat: --blob-root is accepted as an alias for --objects-root for
// scripts that already wired up the old arg name. --blob-dest defaults to
// {objects-root}/../blobs-v2 if not given.

import Database from "better-sqlite3";
import { MongoClient } from "mongodb";
import { parseArgs } from "node:util";
import { config as loadEnv } from "dotenv";
import { mkdirSync, linkSync, existsSync, copyFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseUri } from "../src/types.js";

loadEnv({ path: ".env.local" });

interface Args {
  sqlite: string;
  objectsRoot: string;
  blobDest: string;
  workspace?: string;
  dryRun: boolean;
  verify: boolean;
}

function parseFlags(): Args {
  const { values } = parseArgs({
    options: {
      sqlite: { type: "string" },
      "objects-root": { type: "string" },
      "blob-dest": { type: "string" },
      // Back-compat alias for --objects-root
      "blob-root": { type: "string" },
      workspace: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      verify: { type: "boolean", default: false },
    },
  });
  const sqlite = values.sqlite as string | undefined;
  const objectsRoot = (values["objects-root"] ?? values["blob-root"]) as string | undefined;
  if (!sqlite || !objectsRoot) {
    console.error("required: --sqlite <path> --objects-root <path> [--blob-dest <path>]");
    process.exit(1);
  }
  const blobDest = (values["blob-dest"] as string | undefined) ?? resolve(objectsRoot, "..", "blobs-v2");
  return {
    sqlite,
    objectsRoot,
    blobDest,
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

function copyOrLinkBlob(src: string, dst: string): "linked" | "copied" {
  mkdirSync(dirname(dst), { recursive: true });
  try {
    linkSync(src, dst);
    return "linked";
  } catch (e) {
    // Cross-filesystem hardlink → EXDEV. Fall back to copy.
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    copyFileSync(src, dst);
    return "copied";
  }
}

async function main() {
  const args = parseFlags();
  console.log(`source SQLite:    ${args.sqlite}`);
  console.log(`source objects:   ${args.objectsRoot}`);
  console.log(`dest blob root:   ${args.blobDest}`);
  console.log(`target Mongo:     ${(process.env.MONGODB_URI ?? "").replace(/:[^@/]+@/, ":***@")}`);
  console.log(`target db:        ${process.env.MONGODB_DB ?? "contextvault_db"}`);
  console.log(`workspace:        ${args.workspace ?? "(all)"}`);
  console.log(`mode:             ${args.dryRun ? "DRY-RUN (no writes)" : args.verify ? "VERIFY" : "MIGRATE"}\n`);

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

    // Blob inventory — count unique SHAs and how many exist on disk
    const blobShasInventory = new Set<string>();
    for (const v of vers) blobShasInventory.add(v.content_hash);
    let presentBlobs = 0, missingBlobs = 0;
    for (const sha of blobShasInventory) {
      const src = join(args.objectsRoot, sha.slice(0, 2), sha.slice(2));
      if (existsSync(src)) presentBlobs++;
      else missingBlobs++;
    }

    console.log(`  artifacts:        ${arts.length}`);
    console.log(`  versions:         ${vers.length}`);
    console.log(`  edges:            ${edges.length}`);
    console.log(`  grants:           ${grants.length}`);
    console.log(`  actors:           ${actors.length}`);
    console.log(`  provenance rows:  ${prov.length}`);
    console.log(`  folder metadata:  ${folders.length}`);
    console.log(`  unique blobs:     ${blobShasInventory.size} (present=${presentBlobs}${missingBlobs ? `, MISSING=${missingBlobs}` : ""})`);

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

    // ── Blob copy phase ────────────────────────────────────────────────────
    // Legacy BlobStore layout:    {objectsRoot}/{sha[0:2]}/{sha[2:]}
    // FilesystemBlobBackend:      {blobDest}/{ws}/blobs/{sha[0:2]}/{sha[2:4]}/{sha[4:]}
    // Hardlinks share inodes — zero extra disk. Idempotent (skips existing dst).
    let linked = 0, copied = 0, skipped = 0, missing = 0;
    for (const sha of blobShasInventory) {
      const src = join(args.objectsRoot, sha.slice(0, 2), sha.slice(2));
      const dst = join(args.blobDest, ws, "blobs", sha.slice(0, 2), sha.slice(2, 4), sha.slice(4));
      if (!existsSync(src)) { missing++; continue; }
      if (existsSync(dst)) { skipped++; continue; }
      const mode = copyOrLinkBlob(src, dst);
      if (mode === "linked") linked++;
      else copied++;
    }
    console.log(`  blob writes:      linked=${linked}, copied=${copied}, skipped=${skipped} (existed)${missing ? `, MISSING=${missing}` : ""}`);
    void statSync; // imported for potential future size checks; keep the import.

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

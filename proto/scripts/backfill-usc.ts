// Phase 4: backfill USC primitives on existing artifacts.
//
// For every version in production where `usc IS NULL`, synthesize the USC
// block via the legacy_artifact adapter and write it back. Idempotent (skips
// versions that already have usc), resumable, batched.
//
// Usage:
//   npx tsx scripts/backfill-usc.ts
//     [--workspace ws-xxx]        # restrict to one workspace
//     [--batch 64]                # docs per bulkWrite
//     [--dry-run]                 # count only
//
// After this script runs, the result is: 100% of production versions have a
// usc block; the substrate is uniform and uscQuery returns hits for all data.

import { MongoClient } from "mongodb";
import { parseArgs } from "node:util";
import { config as loadEnv } from "dotenv";
import { deriveLegacyUsc } from "../src/adapters/legacy_artifact.js";

loadEnv({ path: ".env.local" });

function args() {
  const { values } = parseArgs({
    options: {
      workspace: { type: "string" },
      batch: { type: "string", default: "64" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  return {
    workspace: values.workspace as string | undefined,
    batch: Math.max(1, Number(values.batch)),
    dryRun: Boolean(values["dry-run"]),
  };
}

interface RawVersion {
  uri: string;
  version: number;
  author_id: string;
  created_at: string;
  doc_kind: string | null;
}

async function main() {
  const opts = args();
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error("MONGODB_URI not set"); process.exit(1); }
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(process.env.MONGODB_DB ?? "contextvault_db");
  const versions = db.collection("versions");

  // Filter: versions where usc is null OR missing entirely (legacy)
  const filter: Record<string, unknown> = {
    $or: [{ usc: null }, { usc: { $exists: false } }],
  };
  if (opts.workspace) filter.workspace_id = opts.workspace;

  const total = await versions.countDocuments(filter);
  console.log(`${total} versions need USC backfill${opts.workspace ? ` (workspace: ${opts.workspace})` : " (all workspaces)"}\n`);
  if (opts.dryRun || total === 0) { await client.close(); return; }

  let done = 0;
  const cursor = versions.find(filter, {
    projection: { _id: 0, uri: 1, version: 1, author_id: 1, created_at: 1, doc_kind: 1, workspace_id: 1 },
  });
  let batch: Array<RawVersion & { workspace_id: string }> = [];

  const flush = async () => {
    if (batch.length === 0) return;
    const ops = batch.map((v) => {
      const usc = deriveLegacyUsc({
        uri: v.uri,
        version_created_at: v.created_at,
        version_author_id: v.author_id,
        doc_kind: v.doc_kind,
      });
      return {
        updateOne: {
          filter: { workspace_id: v.workspace_id, uri: v.uri, version: v.version },
          update: { $set: { usc } },
        },
      };
    });
    await versions.bulkWrite(ops, { ordered: false });
    done += batch.length;
    process.stdout.write(`\r  ${done}/${total} (${Math.floor((done / total) * 100)}%)`);
    batch = [];
  };

  for await (const v of cursor) {
    batch.push(v as RawVersion & { workspace_id: string });
    if (batch.length >= opts.batch) await flush();
  }
  await flush();
  console.log(`\n\nDone — ${done} backfilled.`);

  // Quick verification
  const remaining = await versions.countDocuments({ $or: [{ usc: null }, { usc: { $exists: false } }] });
  console.log(`Remaining without usc: ${remaining} (expected: 0)`);

  await client.close();
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });

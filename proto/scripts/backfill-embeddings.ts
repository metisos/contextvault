// Backfill embeddings for a SQLite vault (schema V8).
//
// The daemon already does this automatically in the background on boot; this
// script is the manual/observable variant for large vaults or offline runs.
// Idempotent: only touches versions where embedding IS NULL (empty-text rows
// get semantic_text='' stamped so they're never revisited).
//
// Usage:
//   npx tsx scripts/backfill-embeddings.ts
//     [--data-dir <path>]   [default: $RCOM_ROOT or ~/.contextvault]
//     [--dry-run]           [count only]
//
// The Mongo counterpart lives in cloud/scripts/backfill-embeddings-mongo.ts.

import { join } from "node:path";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { openDb } from "../src/db.js";
import { makeEmbedProvider } from "../src/embed/factory.js";
import { EmbedQueue } from "../src/storage/sqlite/semantic.js";

const { values } = parseArgs({
  options: {
    "data-dir": { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});

const root = values["data-dir"] ?? process.env.RCOM_ROOT ?? join(homedir(), ".contextvault");
const db = openDb(join(root, "ctx.sqlite"));

const { todo } = db
  .prepare(
    `SELECT COUNT(*) AS todo FROM versions v
      JOIN artifacts a ON a.uri = v.uri AND a.head_version = v.version
     WHERE a.deleted_at IS NULL AND v.embedding IS NULL`,
  )
  .get() as { todo: number };

console.log(`${todo} head version(s) missing embeddings (${root}/ctx.sqlite)`);
if (values["dry-run"] || todo === 0) process.exit(0);

const embedder = makeEmbedProvider();
if (embedder.model_id === "noop") {
  console.error("EMBED_BACKEND=noop — nothing to do (set nomic to embed for real)");
  process.exit(1);
}
console.log(`embedder: ${embedder.model_id} (${embedder.dimensions}d)\n`);

const queue = new EmbedQueue(db, embedder);
const done = await queue.backfillMissing({ log: true, pauseMs: 50 });
console.log(`\nDone — ${done} embedded.`);
db.close();

// One-shot: backfill V4 metadata (headline, first_paragraph, word_count, doc_kind)
// for any artifacts whose head version was uploaded before the V4 migration.
// Idempotent — only touches rows where headline IS NULL.

import Database from "better-sqlite3";
import { extractMetadata } from "../src/extract_metadata.js";

const dbPath = process.env.RCOM_DB ?? ".rcom/ctx.sqlite";
const db = new Database(dbPath);

const rows = db
  .prepare(
    `SELECT a.uri, a.name, a.content_type, v.version, v.text_extract
     FROM artifacts a
     JOIN versions v ON v.uri = a.uri AND v.version = a.head_version
     WHERE a.deleted_at IS NULL AND v.headline IS NULL AND v.doc_kind IS NULL`,
  )
  .all() as Array<{
  uri: string;
  name: string;
  content_type: string;
  version: number;
  text_extract: string | null;
}>;

console.log(`Backfilling ${rows.length} artifacts at ${dbPath}`);

const update = db.prepare(
  `UPDATE versions SET headline = ?, first_paragraph = ?, word_count = ?, doc_kind = ?
   WHERE uri = ? AND version = ?`,
);

for (const row of rows) {
  const meta = extractMetadata(row.text_extract, row.content_type, row.name);
  update.run(
    meta.headline,
    meta.first_paragraph,
    meta.word_count,
    meta.doc_kind,
    row.uri,
    row.version,
  );
  const tail = meta.headline ? meta.headline.slice(0, 80) : "(no headline)";
  console.log(`  ${row.uri}  →  [${meta.doc_kind}] ${tail}`);
}

db.close();
console.log("Done.");

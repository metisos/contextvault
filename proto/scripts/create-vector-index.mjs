#!/usr/bin/env node
/**
 * Idempotent: create the Atlas Vector Search index on contextvault_db.versions
 * for the hybrid-search vector lane (RCOM_VECTOR_BACKEND=atlas).
 *
 *   embedding  → 768-dim cosine vector (nomic-embed-text-v1.5)
 *   workspace_id, doc_kind → filter fields (pre-filter inside $vectorSearch)
 *
 * Usage: MONGODB_URI=... [MONGODB_DB=contextvault_db] [VECTOR_INDEX=vector_index]
 *        node scripts/create-vector-index.mjs
 */
import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
const dbName = process.env.MONGODB_DB || 'contextvault_db';
const indexName = process.env.VECTOR_INDEX || 'vector_index';

const def = {
  name: indexName,
  type: 'vectorSearch',
  definition: {
    fields: [
      { type: 'vector', path: 'embedding', numDimensions: 768, similarity: 'cosine' },
      { type: 'filter', path: 'workspace_id' },
      { type: 'filter', path: 'doc_kind' },
    ],
  },
};

const c = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
await c.connect();
const versions = c.db(dbName).collection('versions');

const existing = await versions.listSearchIndexes().toArray();
const found = existing.find((i) => i.name === indexName);
if (found) {
  console.log(`index '${indexName}' already exists — status=${found.status} queryable=${found.queryable}`);
} else {
  const name = await versions.createSearchIndex(def);
  console.log(`created search index '${name}'. building...`);
}

// Poll until queryable (or timeout)
const deadline = Date.now() + 8 * 60 * 1000;
let last = '';
while (Date.now() < deadline) {
  const idx = (await versions.listSearchIndexes().toArray()).find((i) => i.name === indexName);
  const s = `status=${idx?.status} queryable=${idx?.queryable}`;
  if (s !== last) { console.log(s); last = s; }
  if (idx?.queryable) { console.log('INDEX READY ✓'); break; }
  await new Promise((r) => setTimeout(r, 10000));
}
await c.close();
